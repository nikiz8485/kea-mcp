import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { resolveAuth, type ServerConfig } from "../config.js";

export type KeaService = "dhcp4" | "dhcp6" | "d2" | "ca";

export interface KeaResult {
  result: number;
  text?: string;
  arguments?: any;
}

export interface KeaClient {
  command(service: "dhcp4" | "dhcp6" | "d2" | "ca", command: string, args?: object): Promise<KeaResult>;
}

export class KeaConnectionError extends Error {
  override name = "KeaConnectionError";

  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
  }
}

export class KeaCommandError extends Error {
  override name = "KeaCommandError";
  readonly service: KeaService;
  readonly command: string;
  readonly result: number;
  readonly text?: string;

  constructor(
    service: KeaService,
    command: string,
    result: number,
    text: string | undefined,
    message: string,
  ) {
    super(message);
    this.service = service;
    this.command = command;
    this.result = result;
    this.text = text;
  }
}

export interface KeaHooks {
  lease_cmds: boolean;
  host_cmds: boolean;
  stat_cmds: boolean;
  ha: boolean;
}

export interface KeaCapabilities {
  version: string | null;
  commands: string[];
  hooks: KeaHooks;
}

export interface KeaClientOptions {
  timeoutMs?: number;
  env?: NodeJS.ProcessEnv;
  serverName?: string;
}

const DEFAULT_TIMEOUT_MS = 10_000;

function displayEndpoint(endpoint: string): string {
  if (endpoint.startsWith("unix://")) return endpoint;
  try {
    const url = new URL(endpoint);
    if (url.username || url.password) {
      return `${url.protocol}//${url.host}${url.pathname}`;
    }
  } catch {
    // fall through
  }
  return endpoint;
}

interface Target {
  endpoint: string;
  mode: "direct" | "ca";
}

function resolveTarget(service: KeaService, server: ServerConfig, serverName: string): Target {
  if (service === "ca") {
    if (!server.controlAgent) {
      throw new KeaConnectionError(
        `server "${serverName}": no controlAgent endpoint configured`,
      );
    }
    return { endpoint: server.controlAgent, mode: "direct" };
  }
  const direct = server[service];
  if (direct) return { endpoint: direct, mode: "direct" };
  if (server.controlAgent) return { endpoint: server.controlAgent, mode: "ca" };
  throw new KeaConnectionError(
    `server "${serverName}": no endpoint configured for service ${service} (set ${service} or controlAgent)`,
  );
}

function buildPayload(
  service: KeaService,
  command: string,
  args: object | undefined,
  mode: "direct" | "ca",
): Record<string, unknown> {
  const payload: Record<string, unknown> = { command };
  if (mode === "ca") payload.service = [service];
  if (args !== undefined) payload.arguments = args;
  return payload;
}

function postJson(
  endpoint: string,
  server: ServerConfig,
  serverName: string,
  body: string,
  headers: Record<string, string>,
  timeoutMs: number,
  env: NodeJS.ProcessEnv,
): Promise<unknown> {
  const auth = resolveAuth(server, serverName, env);
  if (auth !== undefined) {
    const token = Buffer.from(`${auth.user}:${auth.password}`).toString("base64");
    headers.authorization = `Basic ${token}`;
  }
  const shown = displayEndpoint(endpoint);

  return new Promise((resolve, reject) => {
    let req: http.ClientRequest;
    let settled = false;

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };

    const onResponse = (res: http.IncomingMessage) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk: Buffer) => chunks.push(chunk));
      res.on("error", (error) => {
        fail(new KeaConnectionError(`connection error while reading response from Kea at ${shown}: ${error.message}`, { cause: error }));
      });
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        const status = res.statusCode ?? 0;
        if (status === 401 || status === 403) {
          fail(new KeaConnectionError(`Kea at ${shown} rejected authentication (HTTP ${status})`));
          return;
        }
        if (status < 200 || status >= 300) {
          const snippet = text.length > 200 ? `${text.slice(0, 200)}...` : text;
          fail(new KeaConnectionError(`Kea at ${shown} returned HTTP ${status}${snippet ? `: ${snippet}` : ""}`));
          return;
        }
        try {
          finish(JSON.parse(text));
        } catch {
          fail(new KeaConnectionError(`invalid JSON response from Kea at ${shown}`));
        }
      });
    };

    try {
      if (endpoint.startsWith("unix://")) {
        const socketPath = endpoint.slice("unix://".length);
        req = http.request(
          {
            socketPath,
            path: "/",
            method: "POST",
            headers,
          },
          onResponse,
        );
      } else {
        const url = new URL(endpoint);
        const requestPath = `${url.pathname || "/"}${url.search}`;
        const common = {
          method: "POST",
          path: requestPath,
          headers,
          timeout: timeoutMs,
        };
        if (url.protocol === "https:") {
          const tls = server.tls;
          let ca: Buffer | undefined;
          if (tls?.ca !== undefined) {
            try {
              ca = readFileSync(tls.ca);
            } catch (error) {
              const reason = error instanceof Error ? error.message : String(error);
              fail(new KeaConnectionError(`cannot read TLS CA file ${tls.ca} for server "${serverName}": ${reason}`));
              return;
            }
          }
          req = https.request(
            {
              ...common,
              hostname: url.hostname,
              port: url.port ? Number(url.port) : 443,
              ...(ca !== undefined ? { ca } : {}),
              rejectUnauthorized: tls?.insecure === true ? false : true,
            },
            onResponse,
          );
        } else {
          req = http.request(
            {
              ...common,
              hostname: url.hostname,
              port: url.port ? Number(url.port) : 80,
            },
            onResponse,
          );
        }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      fail(new KeaConnectionError(`invalid endpoint for Kea at ${shown}: ${reason}`));
      return;
    }

    const timer = setTimeout(() => {
      req.destroy(new KeaConnectionError(`request to Kea at ${shown} timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    timer.unref?.();

    req.on("timeout", () => {
      req.destroy(new KeaConnectionError(`request to Kea at ${shown} timed out after ${timeoutMs} ms`));
    });

    req.on("error", (error) => {
      clearTimeout(timer);
      if (error instanceof KeaConnectionError) {
        fail(error);
        return;
      }
      fail(
        new KeaConnectionError(
          `cannot reach Kea at ${shown}: ${error.message}`,
          { cause: error },
        ),
      );
    });

    req.on("close", () => {
      clearTimeout(timer);
    });

    req.end(body);
  });
}

function interpretResponse(
  service: KeaService,
  command: string,
  endpoint: string,
  raw: unknown,
): KeaResult {
  const shown = displayEndpoint(endpoint);
  let item: unknown = raw;
  if (Array.isArray(raw)) {
    if (raw.length === 0) {
      throw new KeaConnectionError(`empty response array from Kea Control Agent at ${shown}`);
    }
    item = raw[0];
  }
  if (item === null || typeof item !== "object") {
    throw new KeaConnectionError(`unexpected response from Kea at ${shown}`);
  }
  const record = item as Record<string, unknown>;
  if (typeof record.result !== "number") {
    throw new KeaConnectionError(`response from Kea at ${shown} has no numeric "result" field`);
  }

  const text = typeof record.text === "string" ? record.text : undefined;
  const result = record.result;
  const response: KeaResult = { result };
  if (text !== undefined) response.text = text;
  if (record.arguments !== undefined) response.arguments = record.arguments;

  const suffix = text !== undefined ? ` (${text})` : "";
  switch (result) {
    case 0:
    case 3:
      return response;
    case 1:
      throw new KeaCommandError(service, command, result, text, `Kea command ${command} failed${suffix}`);
    case 2:
      throw new KeaCommandError(
        service,
        command,
        result,
        text,
        `command not supported: is the hook library (lease_cmds/host_cmds/stat_cmds) loaded?${suffix}`,
      );
    case 4:
      throw new KeaCommandError(
        service,
        command,
        result,
        text,
        `conflict while running Kea command ${command}${suffix}`,
      );
    default:
      throw new KeaCommandError(
        service,
        command,
        result,
        text,
        `unexpected result code ${result} from Kea command ${command}${suffix}`,
      );
  }
}

export function createKeaClient(
  server: ServerConfig,
  options: KeaClientOptions = {},
): KeaClient {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const env = options.env ?? process.env;
  const serverName = options.serverName ?? "main";

  return {
    async command(service, command, args) {
      const target = resolveTarget(service, server, serverName);
      const payload = buildPayload(service, command, args, target.mode);
      const headers: Record<string, string> = {
        "content-type": "application/json",
        accept: "application/json",
      };
      const raw = await postJson(
        target.endpoint,
        server,
        serverName,
        JSON.stringify(payload),
        headers,
        timeoutMs,
        env,
      );
      return interpretResponse(service, command, target.endpoint, raw);
    },
  };
}

const capabilityCache = new WeakMap<KeaClient, Map<KeaService, Promise<KeaCapabilities>>>();

function emptyHooks(): KeaHooks {
  return { lease_cmds: false, host_cmds: false, stat_cmds: false, ha: false };
}

function detectHooks(commands: string[]): KeaHooks {
  // "leases-reclaim" and "statistic-*" are built into Kea and say nothing about hooks.
  return {
    lease_cmds: commands.some((name) => /^lease[46]-/.test(name)),
    host_cmds: commands.some((name) => name.startsWith("reservation")),
    stat_cmds: commands.some((name) => name.startsWith("stat-")),
    ha: commands.some((name) => name.startsWith("ha-")),
  };
}

/** "3.0.5 (3.0.5 (... apk))\npremium: yes ..." -> "3.0.5" */
function shortVersion(text: string): string {
  const firstLine = text.trim().split("\n")[0] as string;
  return firstLine.split(" (")[0] as string;
}

async function queryCapabilities(
  client: KeaClient,
  service: KeaService,
): Promise<KeaCapabilities> {
  let version: string | null = null;
  try {
    const response = await client.command(service, "version-get");
    const args = response.arguments as Record<string, unknown> | undefined;
    if (args && typeof args.extended === "string") version = args.extended;
    else if (args && typeof args.version === "string") version = args.version;
    else if (typeof response.text === "string") version = response.text;
    if (version !== null) version = shortVersion(version);
  } catch {
    version = null;
  }

  let commands: string[] = [];
  try {
    const response = await client.command(service, "list-commands");
    const raw = response.arguments;
    if (Array.isArray(raw)) {
      commands = raw.filter((entry): entry is string => typeof entry === "string");
    } else if (raw && typeof raw === "object" && Array.isArray((raw as Record<string, unknown>).commands)) {
      commands = ((raw as Record<string, unknown>).commands as unknown[]).filter(
        (entry): entry is string => typeof entry === "string",
      );
    }
  } catch {
    commands = [];
  }

  return { version, commands, hooks: commands.length > 0 ? detectHooks(commands) : emptyHooks() };
}

/** Detects version, commands and hook capabilities for a service. Cached per client and service. */
export async function detectCapabilities(
  client: KeaClient,
  service: KeaService,
  options: { refresh?: boolean } = {},
): Promise<KeaCapabilities> {
  let perClient = capabilityCache.get(client);
  if (!perClient) {
    perClient = new Map();
    capabilityCache.set(client, perClient);
  }
  if (options.refresh === true) perClient.delete(service);
  const cached = perClient.get(service);
  if (cached) return cached;

  const pending = queryCapabilities(client, service);
  perClient.set(service, pending);
  try {
    return await pending;
  } catch (error) {
    perClient.delete(service);
    throw error;
  }
}

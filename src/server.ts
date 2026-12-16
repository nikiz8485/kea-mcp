import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AuditLogger } from "./audit.js";
import {
  resolveServerName,
  type AppConfig,
  type ServerConfig,
} from "./config.js";
import { createKeaClient, type KeaClient } from "./kea/client.js";
import { createState } from "./state.js";
import { registerTools as registerConfigChangeTools } from "./tools/config-change.js";
import { registerTools as registerConfigTools } from "./tools/config.js";
import { registerTools as registerLeaseTools } from "./tools/leases.js";
import { registerTools as registerReservationTools } from "./tools/reservations.js";
import { registerTools as registerServersTools } from "./tools/servers.js";
import { registerTools as registerStatusTools } from "./tools/status.js";
import type { ToolContext } from "./tools/types.js";

export type { ToolContext } from "./tools/types.js";

export interface ToolContextOptions {
  env?: NodeJS.ProcessEnv;
  timeoutMs?: number;
  audit?: AuditLogger;
}

export function packageVersion(): string {
  const url = new URL("../package.json", import.meta.url);
  const raw = readFileSync(url, "utf8");
  const parsed = JSON.parse(raw) as { version?: unknown };
  if (typeof parsed.version !== "string" || parsed.version.length === 0) {
    throw new Error("package.json has no version");
  }
  return parsed.version;
}

export function createToolContext(
  config: AppConfig,
  options: ToolContextOptions = {},
): ToolContext {
  const env = options.env ?? process.env;
  const clients = new Map<string, KeaClient>();

  return {
    config,
    audit: options.audit ?? new AuditLogger(config.auditLog),
    allowWrites: config.allowWrites,
    env,
    tokenSecret: randomBytes(32),
    state: createState(),
    client(serverName?: string): KeaClient {
      const name = resolveServerName(config, serverName);
      const cached = clients.get(name);
      if (cached) return cached;
      const serverConfig = config.servers[name] as ServerConfig;
      const client = createKeaClient(serverConfig, {
        env,
        serverName: name,
        ...(options.timeoutMs !== undefined ? { timeoutMs: options.timeoutMs } : {}),
      });
      clients.set(name, client);
      return client;
    },
  };
}

export function createServer(ctx: ToolContext): McpServer {
  const server = new McpServer(
    { name: "kea-mcp", version: packageVersion() },
    { capabilities: { tools: {} } },
  );
  registerServersTools(server, ctx);
  registerStatusTools(server, ctx);
  registerConfigTools(server, ctx);
  registerLeaseTools(server, ctx);
  registerReservationTools(server, ctx);
  registerConfigChangeTools(server, ctx);
  return server;
}

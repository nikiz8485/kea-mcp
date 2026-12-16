import { readFileSync } from "node:fs";
import { z } from "zod";

export class ConfigError extends Error {
  override name = "ConfigError";
}

function isValidEndpoint(value: string): boolean {
  if (value.startsWith("unix://")) {
    const path = value.slice("unix://".length);
    return path.startsWith("/") && path.length > 1;
  }
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

const endpointSchema = z
  .string()
  .trim()
  .min(1, "must not be empty")
  .refine(isValidEndpoint, {
    message: "must be an http://, https:// or unix:///absolute/path endpoint",
  });

const authSchema = z
  .object({
    user: z.string().min(1, "must not be empty").optional(),
    passwordEnv: z.string().min(1, "must not be empty").optional(),
    password: z.string().optional(),
  })
  .strict();

const tlsSchema = z
  .object({
    ca: z.string().min(1, "must not be empty").optional(),
    insecure: z.boolean().optional(),
  })
  .strict();

const serverSchema = z
  .object({
    dhcp4: endpointSchema.optional(),
    dhcp6: endpointSchema.optional(),
    d2: endpointSchema.optional(),
    controlAgent: endpointSchema.optional(),
    auth: authSchema.optional(),
    tls: tlsSchema.optional(),
  })
  .strict()
  .refine(
    (server) => Boolean(server.dhcp4 || server.dhcp6 || server.d2 || server.controlAgent),
    { message: "must define at least one of dhcp4, dhcp6, d2 or controlAgent" },
  );

const fileConfigSchema = z
  .object({
    servers: z.record(z.string().min(1), serverSchema),
    allowWrites: z.boolean().optional(),
    auditLog: z.string().min(1).optional(),
    backupDir: z.string().min(1).optional(),
  })
  .strict();

export type KeaServiceName = "dhcp4" | "dhcp6" | "d2" | "ca";

export interface ServerAuthConfig {
  user?: string;
  passwordEnv?: string;
  password?: string;
}

export interface ServerTlsConfig {
  ca?: string;
  insecure?: boolean;
}

export interface ServerConfig {
  dhcp4?: string;
  dhcp6?: string;
  d2?: string;
  controlAgent?: string;
  auth?: ServerAuthConfig;
  tls?: ServerTlsConfig;
}

export interface AppConfig {
  servers: Record<string, ServerConfig>;
  allowWrites: boolean;
  auditLog?: string;
  backupDir?: string;
}

export interface ResolvedAuth {
  user: string;
  password: string;
}

function formatZodError(error: z.ZodError, source: string): string {
  const parts = error.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    return `${path}: ${issue.message}`;
  });
  return `invalid config (${source}): ${parts.join("; ")}`;
}

function nonEmpty(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function parseAllowWritesEnv(value: string | undefined): boolean | undefined {
  const trimmed = nonEmpty(value);
  if (trimmed === undefined) return undefined;
  const lowered = trimmed.toLowerCase();
  if (lowered === "1" || lowered === "true") return true;
  if (lowered === "0" || lowered === "false") return false;
  throw new ConfigError(`KEA_ALLOW_WRITES must be 1 or 0 (got "${trimmed}")`);
}

function parseEndpointEnv(
  env: NodeJS.ProcessEnv,
  name: string,
): string | undefined {
  const value = nonEmpty(env[name]);
  if (value === undefined) return undefined;
  if (!isValidEndpoint(value)) {
    throw new ConfigError(
      `${name} is not a valid endpoint: use http://, https:// or unix:///absolute/path`,
    );
  }
  return value;
}

function loadFileConfig(path: string, env: NodeJS.ProcessEnv): AppConfig {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`cannot read config file ${path}: ${reason}`);
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`config file ${path} is not valid JSON: ${reason}`);
  }

  const result = fileConfigSchema.safeParse(parsedJson);
  if (!result.success) {
    throw new ConfigError(formatZodError(result.error, path));
  }

  const data = result.data;
  if (Object.keys(data.servers).length === 0) {
    throw new ConfigError(`invalid config (${path}): servers: must define at least one server`);
  }

  const envAllowWrites = parseAllowWritesEnv(env.KEA_ALLOW_WRITES);
  const auditLog = nonEmpty(env.KEA_AUDIT_LOG) ?? data.auditLog;
  const backupDir = nonEmpty(env.KEA_BACKUP_DIR) ?? data.backupDir;

  return {
    servers: data.servers,
    allowWrites: envAllowWrites ?? data.allowWrites ?? false,
    ...(auditLog !== undefined ? { auditLog } : {}),
    ...(backupDir !== undefined ? { backupDir } : {}),
  };
}

function loadEnvConfig(env: NodeJS.ProcessEnv): AppConfig {
  const dhcp4 = parseEndpointEnv(env, "KEA_DHCP4_URL");
  const dhcp6 = parseEndpointEnv(env, "KEA_DHCP6_URL");
  const controlAgent = parseEndpointEnv(env, "KEA_URL");

  if (!dhcp4 && !dhcp6 && !controlAgent) {
    throw new ConfigError(
      "no Kea endpoints configured: set KEA_MCP_CONFIG to a JSON config file, or set KEA_URL, KEA_DHCP4_URL and/or KEA_DHCP6_URL",
    );
  }

  const user = nonEmpty(env.KEA_USER);
  const hasPassword = env.KEA_PASSWORD !== undefined;
  const server: ServerConfig = {};
  if (dhcp4) server.dhcp4 = dhcp4;
  if (dhcp6) server.dhcp6 = dhcp6;
  if (controlAgent) server.controlAgent = controlAgent;
  if (user !== undefined || hasPassword) {
    server.auth = {
      ...(user !== undefined ? { user } : {}),
      ...(hasPassword ? { passwordEnv: "KEA_PASSWORD" } : {}),
    };
  }

  const allowWrites = parseAllowWritesEnv(env.KEA_ALLOW_WRITES) ?? false;
  const auditLog = nonEmpty(env.KEA_AUDIT_LOG);
  const backupDir = nonEmpty(env.KEA_BACKUP_DIR);

  return {
    servers: { main: server },
    allowWrites,
    ...(auditLog !== undefined ? { auditLog } : {}),
    ...(backupDir !== undefined ? { backupDir } : {}),
  };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const configPath = nonEmpty(env.KEA_MCP_CONFIG);
  if (configPath !== undefined) {
    return loadFileConfig(configPath, env);
  }
  return loadEnvConfig(env);
}

/** Resolves the configured server name, or picks a default server. */
export function resolveServerName(
  config: AppConfig,
  requested?: string,
): string {
  const names = Object.keys(config.servers);
  if (requested !== undefined) {
    if (!names.includes(requested)) {
      throw new ConfigError(
        `unknown server "${requested}"; configured servers: ${names.join(", ") || "(none)"}`,
      );
    }
    return requested;
  }
  if (names.length === 0) {
    throw new ConfigError("no servers configured");
  }
  if (names.includes("main")) return "main";
  return names[0] as string;
}

/** Resolves basic auth credentials. Throws a ConfigError when the env var is missing. */
export function resolveAuth(
  server: ServerConfig,
  serverName: string,
  env: NodeJS.ProcessEnv = process.env,
): ResolvedAuth | undefined {
  const auth = server.auth;
  if (!auth) return undefined;

  let password = auth.password;
  if (auth.passwordEnv !== undefined) {
    const value = env[auth.passwordEnv];
    if (value === undefined) {
      throw new ConfigError(
        `server "${serverName}": environment variable ${auth.passwordEnv} for the basic auth password is not set`,
      );
    }
    password = value;
  }

  if (auth.user === undefined && password === undefined) return undefined;
  return { user: auth.user ?? "", password: password ?? "" };
}

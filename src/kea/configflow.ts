import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { AppConfig } from "../config.js";
import { KeaCommandError, type KeaClient, type KeaResult } from "./client.js";
import { fetchConfigArguments, type ToolService } from "./data.js";
import { cloneJson, hashJson } from "./json.js";

export interface ConfigTestResult {
  ok: boolean;
  result: number;
  text?: string;
  unsupported?: boolean;
}

export async function runConfigTest(
  client: KeaClient,
  service: ToolService,
  config: Record<string, unknown>,
): Promise<ConfigTestResult> {
  try {
    const response = await client.command(service, "config-test", config);
    return {
      ok: response.result === 0,
      result: response.result,
      ...(response.text !== undefined ? { text: response.text } : {}),
    };
  } catch (error) {
    if (error instanceof KeaCommandError) {
      if (error.result === 2) {
        return { ok: false, result: 2, text: error.message, unsupported: true };
      }
      return {
        ok: false,
        result: error.result,
        ...(error.text !== undefined ? { text: error.text } : { text: error.message }),
      };
    }
    throw error;
  }
}

export function backupRoot(config: AppConfig): string {
  return resolve(config.backupDir ?? "./kea-mcp-backups");
}

export function serverBackupDir(config: AppConfig, serverName: string): string {
  return join(backupRoot(config), serverName);
}

export interface BackupInfo {
  id: string;
  createdAt: string;
  service?: ToolService;
  hash?: string;
  path: string;
}

function timestampForFilename(date: Date): string {
  return date.toISOString().replace(/[:.]/g, "-");
}

export function saveBackup(
  config: AppConfig,
  serverName: string,
  service: ToolService,
  configDoc: Record<string, unknown>,
): BackupInfo {
  const dir = serverBackupDir(config, serverName);
  mkdirSync(dir, { recursive: true });
  const now = new Date();
  const id = `${timestampForFilename(now)}-${randomBytes(3).toString("hex")}.json`;
  const path = join(dir, id);
  const wrapper = {
    server: serverName,
    service,
    createdAt: now.toISOString(),
    hash: hashJson(configDoc),
    config: configDoc,
  };
  writeFileSync(path, `${JSON.stringify(wrapper, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  return { id, createdAt: now.toISOString(), service, hash: wrapper.hash, path };
}

export interface BackupContent extends BackupInfo {
  config: Record<string, unknown>;
}

export function readBackup(config: AppConfig, serverName: string, backupId: string): BackupContent {
  if (!/^[A-Za-z0-9._-]+\.json$/.test(backupId)) {
    throw new Error(`invalid backup id "${backupId}"`);
  }
  const path = join(serverBackupDir(config, serverName), backupId);
  if (!existsSync(path)) {
    throw new Error(`backup "${backupId}" not found for server "${serverName}"`);
  }
  const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  let configDoc: Record<string, unknown>;
  let service: ToolService | undefined;
  let createdAt: string | undefined;
  if (
    parsed.config !== null &&
    typeof parsed.config === "object" &&
    !Array.isArray(parsed.config)
  ) {
    configDoc = parsed.config as Record<string, unknown>;
    service = parsed.service === "dhcp6" ? "dhcp6" : parsed.service === "dhcp4" ? "dhcp4" : undefined;
    createdAt = typeof parsed.createdAt === "string" ? parsed.createdAt : undefined;
  } else {
    configDoc = parsed;
  }
  const stat = statSync(path);
  return {
    id: backupId,
    path,
    createdAt: createdAt ?? stat.mtime.toISOString(),
    ...(service !== undefined ? { service } : {}),
    hash: hashJson(configDoc),
    config: configDoc,
  };
}

export function listBackups(config: AppConfig, serverName: string): BackupInfo[] {
  const dir = serverBackupDir(config, serverName);
  if (!existsSync(dir)) return [];
  const entries: BackupInfo[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith(".json")) continue;
    try {
      const content = readBackup(config, serverName, name);
      entries.push({
        id: content.id,
        createdAt: content.createdAt,
        ...(content.service !== undefined ? { service: content.service } : {}),
        ...(content.hash !== undefined ? { hash: content.hash } : {}),
        path: content.path,
      });
    } catch {
      // skip unreadable backup files
    }
  }
  entries.sort((a, b) => (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  return entries;
}

export interface ApplyOutcome {
  applied: boolean;
  configTest: ConfigTestResult;
  beforeHash: string;
  after?: Record<string, unknown>;
  verify?: {
    statusOk: boolean;
    hashMatches: boolean;
    expectedHash: string;
    actualHash?: string;
    error?: string;
  };
  persist?: { requested: boolean; ok: boolean; result?: number; error?: string };
  rolledBack?: boolean;
  rollbackOk?: boolean;
  rollbackError?: string;
  error?: string;
}

export interface ApplyOptions {
  before: Record<string, unknown>;
  persist: boolean;
  configFile?: string;
  skipConfigTest?: boolean;
}

async function verifyRunningConfig(
  client: KeaClient,
  service: ToolService,
  expectedHash: string,
): Promise<ApplyOutcome["verify"] & object> {
  let statusOk = false;
  let error: string | undefined;
  try {
    const status = await client.command(service, "status-get");
    if (status.result === 0) statusOk = true;
    else error = `status-get returned result ${status.result}`;
  } catch (caught) {
    error = `status-get failed: ${caught instanceof Error ? caught.message : String(caught)}`;
  }
  let actualHash: string | undefined;
  try {
    const after = await fetchConfigArguments(client, service);
    actualHash = hashJson(after);
  } catch (caught) {
    const readError = `config-get failed: ${caught instanceof Error ? caught.message : String(caught)}`;
    error = error === undefined ? readError : `${error}; ${readError}`;
  }
  const hashMatches = actualHash !== undefined && actualHash === expectedHash;
  if (actualHash !== undefined && !hashMatches && error === undefined) {
    error = "config-get returned a different configuration hash than expected";
  }
  return {
    statusOk,
    hashMatches,
    expectedHash,
    ...(actualHash !== undefined ? { actualHash } : {}),
    ...(error !== undefined ? { error } : {}),
  };
}

async function configSet(
  client: KeaClient,
  service: ToolService,
  configDoc: Record<string, unknown>,
): Promise<KeaResult> {
  return client.command(service, "config-set", configDoc);
}

/** Applies a configuration with config-test, verify and automatic rollback on failed verification. */
export async function applyConfigWithRollback(
  client: KeaClient,
  service: ToolService,
  newConfig: Record<string, unknown>,
  options: ApplyOptions,
): Promise<ApplyOutcome> {
  const before = options.before;
  const beforeHash = hashJson(before);
  const proposed = cloneJson(newConfig);
  const expectedHash = hashJson(proposed);

  const configTest = options.skipConfigTest === true
    ? { ok: true, result: 0, text: "skipped" }
    : await runConfigTest(client, service, proposed);
  if (!configTest.ok) {
    return {
      applied: false,
      configTest,
      beforeHash,
      error: `config-test failed: ${configTest.text ?? `result ${configTest.result}`}`,
    };
  }

  try {
    const setResponse = await configSet(client, service, proposed);
    if (setResponse.result !== 0) {
      return {
        applied: false,
        configTest,
        beforeHash,
        error: `config-set returned result ${setResponse.result}${setResponse.text ? ` (${setResponse.text})` : ""}`,
      };
    }
  } catch (error) {
    return {
      applied: false,
      configTest,
      beforeHash,
      error: `config-set failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const verify = await verifyRunningConfig(client, service, expectedHash);
  if (!verify.statusOk || !verify.hashMatches) {
    let rolledBack = false;
    let rollbackOk = false;
    let rollbackError: string | undefined;
    try {
      await configSet(client, service, before);
      const rollbackVerify = await verifyRunningConfig(client, service, beforeHash);
      rollbackOk = rollbackVerify.statusOk && rollbackVerify.hashMatches;
      rolledBack = rollbackOk;
      if (!rollbackOk) {
        rollbackError = rollbackVerify.error ?? "rollback verification failed";
      }
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
      void rolledBack;
    }
    return {
      applied: false,
      configTest,
      beforeHash,
      verify,
      rolledBack: true,
      rollbackOk,
      ...(rollbackError !== undefined ? { rollbackError } : {}),
      error: `verification after config-set failed (${verify.error ?? "hash mismatch"}); ${
        rollbackOk ? "automatic rollback to the backup succeeded" : `automatic rollback failed: ${rollbackError ?? "unknown error"}`
      }`,
    };
  }

  let after: Record<string, unknown> | undefined;
  try {
    after = await fetchConfigArguments(client, service);
  } catch {
    after = proposed;
  }

  let persist: ApplyOutcome["persist"];
  if (options.persist) {
    try {
      const persistArgs: Record<string, unknown> =
        options.configFile !== undefined ? { filename: options.configFile } : {};
      const response = await client.command(service, "config-write", persistArgs);
      const ok = response.result === 0;
      persist = {
        requested: true,
        ok,
        result: response.result,
        ...(!ok && response.text !== undefined ? { error: response.text } : {}),
      };
    } catch (error) {
      persist = {
        requested: true,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  } else {
    persist = { requested: false, ok: true };
  }

  return {
    applied: true,
    configTest,
    beforeHash,
    ...(after !== undefined ? { after } : {}),
    verify,
    persist,
  };
}

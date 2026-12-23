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
import { fetchConfigWithHash, stripHash, type ToolService } from "./data.js";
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
    configDoc = stripHash(parsed.config as Record<string, unknown>);
    service = parsed.service === "dhcp6" ? "dhcp6" : parsed.service === "dhcp4" ? "dhcp4" : undefined;
    createdAt = typeof parsed.createdAt === "string" ? parsed.createdAt : undefined;
  } else {
    configDoc = stripHash(parsed);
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

export interface VerifyResult {
  statusOk: boolean;
  hashMatches: boolean;
  /**
   * "kea-hash": the hash from config-set equals the hash from the following config-get.
   * "changed": Kea reported no hash; the check is status-get, a readable config-get and
   * a running configuration that differs from the one before the change.
   */
  method: "kea-hash" | "changed";
  expectedHash?: string;
  actualHash?: string;
  error?: string;
}

export interface ApplyOutcome {
  applied: boolean;
  configTest: ConfigTestResult;
  beforeHash: string;
  after?: Record<string, unknown>;
  /** hashJson of the configuration that config-get returned after the change. */
  afterHash?: string;
  verify?: VerifyResult;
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

interface VerifyExpectation {
  /** Hash returned by config-set, when Kea reported one. */
  setHash?: string;
  /** hashJson values the running configuration must not have (fallback method only). */
  mustDiffer?: string[];
}

async function verifyRunningConfig(
  client: KeaClient,
  service: ToolService,
  expectation: VerifyExpectation,
): Promise<{ verify: VerifyResult; running?: Record<string, unknown> }> {
  let statusOk = false;
  let error: string | undefined;
  try {
    const status = await client.command(service, "status-get");
    if (status.result === 0) statusOk = true;
    else error = `status-get returned result ${status.result}`;
  } catch (caught) {
    error = `status-get failed: ${caught instanceof Error ? caught.message : String(caught)}`;
  }
  let running: Record<string, unknown> | undefined;
  let actualHash: string | undefined;
  try {
    const fetched = await fetchConfigWithHash(client, service);
    running = fetched.config;
    actualHash = fetched.hash;
  } catch (caught) {
    const readError = `config-get failed: ${caught instanceof Error ? caught.message : String(caught)}`;
    error = error === undefined ? readError : `${error}; ${readError}`;
  }

  const result: VerifyResult = { statusOk, hashMatches: false, method: "changed" };
  if (expectation.setHash !== undefined && actualHash !== undefined) {
    result.method = "kea-hash";
    result.expectedHash = expectation.setHash;
    result.actualHash = actualHash;
    result.hashMatches = actualHash === expectation.setHash;
    if (!result.hashMatches && error === undefined) {
      error = "config-get returned a different configuration hash than config-set";
    }
  } else if (running !== undefined) {
    const runningHash = hashJson(running);
    const unchanged = (expectation.mustDiffer ?? []).includes(runningHash);
    result.hashMatches = !unchanged;
    if (unchanged && error === undefined) {
      error = "the running configuration did not change after config-set";
    }
  }
  if (error !== undefined) result.error = error;
  return { verify: result, ...(running !== undefined ? { running } : {}) };
}

function readSetHash(response: KeaResult): string | undefined {
  const args = response.arguments;
  if (args === null || typeof args !== "object" || Array.isArray(args)) return undefined;
  const hash = (args as Record<string, unknown>).hash;
  return typeof hash === "string" && hash.length > 0 ? hash : undefined;
}

/** Applies a configuration with config-test, verify and automatic rollback on failed verification. */
export async function applyConfigWithRollback(
  client: KeaClient,
  service: ToolService,
  newConfig: Record<string, unknown>,
  options: ApplyOptions,
): Promise<ApplyOutcome> {
  const before = stripHash(options.before);
  const beforeHash = hashJson(before);
  const proposed = stripHash(cloneJson(newConfig));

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

  let setHash: string | undefined;
  try {
    const setResponse = await client.command(service, "config-set", proposed);
    if (setResponse.result !== 0) {
      return {
        applied: false,
        configTest,
        beforeHash,
        error: `config-set returned result ${setResponse.result}${setResponse.text ? ` (${setResponse.text})` : ""}`,
      };
    }
    setHash = readSetHash(setResponse);
  } catch (error) {
    return {
      applied: false,
      configTest,
      beforeHash,
      error: `config-set failed: ${error instanceof Error ? error.message : String(error)}`,
    };
  }

  const { verify, running } = await verifyRunningConfig(client, service, {
    ...(setHash !== undefined ? { setHash } : {}),
    // Without a Kea hash the best signal is that the running configuration moved away from
    // the previous one. Kea adds defaults, so equality with the proposed document is not expected.
    mustDiffer: hashJson(proposed) !== beforeHash ? [beforeHash] : [],
  });
  if (!verify.statusOk || !verify.hashMatches) {
    let rollbackOk = false;
    let rollbackError: string | undefined;
    try {
      const restore = await client.command(service, "config-set", before);
      if (restore.result !== 0) {
        rollbackError = `config-set returned result ${restore.result}${restore.text ? ` (${restore.text})` : ""}`;
      } else {
        const failedHash = running !== undefined ? hashJson(running) : undefined;
        const restoreCheck = await verifyRunningConfig(client, service, {
          ...(readSetHash(restore) !== undefined ? { setHash: readSetHash(restore) as string } : {}),
        });
        const restoredHash =
          restoreCheck.running !== undefined ? hashJson(restoreCheck.running) : undefined;
        // Fallback method: the configuration must be readable again and either equal the
        // previous one or differ from the configuration that failed verification.
        const fallbackOk =
          restoreCheck.verify.method === "changed" &&
          restoredHash !== undefined &&
          (restoredHash === beforeHash || failedHash === undefined || restoredHash !== failedHash);
        rollbackOk =
          restoreCheck.verify.statusOk &&
          (restoreCheck.verify.method === "kea-hash" ? restoreCheck.verify.hashMatches : fallbackOk);
        if (!rollbackOk) {
          rollbackError = restoreCheck.verify.error ?? "rollback verification failed";
        }
      }
    } catch (error) {
      rollbackError = error instanceof Error ? error.message : String(error);
    }
    return {
      applied: false,
      configTest,
      beforeHash,
      verify,
      rolledBack: rollbackOk,
      rollbackOk,
      ...(rollbackError !== undefined ? { rollbackError } : {}),
      error: `verification after config-set failed (${verify.error ?? "hash mismatch"}); ${
        rollbackOk ? "automatic rollback to the backup succeeded" : `automatic rollback failed: ${rollbackError ?? "unknown error"}`
      }`,
    };
  }

  const after = running ?? proposed;
  const afterHash = hashJson(after);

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
    after,
    afterHash,
    verify,
    persist,
  };
}

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

export interface AuditEntry {
  tool?: string;
  server?: string;
  service?: string;
  ok?: boolean;
  error?: string;
  [key: string]: unknown;
}

/** Append-only JSONL audit logger. Does nothing when no path is configured. */
export class AuditLogger {
  readonly path: string | undefined;
  private directoryReady = false;

  constructor(path?: string) {
    this.path = path !== undefined && path.length > 0 ? resolve(path) : undefined;
  }

  log(entry: AuditEntry): void {
    if (this.path === undefined) return;
    if (!this.directoryReady) {
      mkdirSync(dirname(this.path), { recursive: true });
      this.directoryReady = true;
    }
    const line = JSON.stringify({ time: new Date().toISOString(), ...entry });
    appendFileSync(this.path, `${line}\n`, { encoding: "utf8", mode: 0o600 });
  }
}

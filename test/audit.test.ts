import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { AuditLogger } from "../src/audit.js";

test("appends JSONL entries and creates missing directories", () => {
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-audit-"));
  try {
    const path = join(dir, "nested", "audit.jsonl");
    const logger = new AuditLogger(path);
    logger.log({ tool: "kea_status", ok: true });
    logger.log({ tool: "kea_config_get", ok: false, error: "boom" });

    const lines = readFileSync(path, "utf8").trim().split("\n");
    assert.equal(lines.length, 2);
    const first = JSON.parse(lines[0] as string) as Record<string, unknown>;
    const second = JSON.parse(lines[1] as string) as Record<string, unknown>;
    assert.equal(first.tool, "kea_status");
    assert.equal(first.ok, true);
    assert.equal(typeof first.time, "string");
    assert.equal(second.error, "boom");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("does nothing when no path is configured", () => {
  const logger = new AuditLogger(undefined);
  assert.doesNotThrow(() => logger.log({ tool: "kea_status", ok: true }));
  assert.equal(logger.path, undefined);
});

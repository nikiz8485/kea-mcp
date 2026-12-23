import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppConfig } from "../src/config.js";
import { createConfirmToken } from "../src/token.js";
import { createHarness, type TestHarness } from "./mcp-helper.js";
import { MockKea } from "./mock-kea.js";

function makeConfig(url: string, dir: string): AppConfig {
  return {
    servers: { main: { dhcp4: url } },
    allowWrites: true,
    auditLog: join(dir, "audit.jsonl"),
    backupDir: join(dir, "backups"),
  };
}

function readAudit(dir: string): Array<Record<string, any>> {
  const path = join(dir, "audit.jsonl");
  return readFileSync(path, "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}

test("config-file reservations list and get", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { hooks: { host_cmds: false } });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const list = await harness.callTool("kea_reservations_list", { subnetId: 1 });
    assert.equal(list.isError, false, list.text);
    assert.equal(list.json.source, "config");
    assert.equal(list.json.total, 1);
    assert.equal(list.json.reservations[0].ip, "192.0.2.50");
    assert.equal(list.json.reservations[0].mac, "02:00:00:00:00:aa");
    assert.equal(list.json.reservations[0].hostname, "reserved-host");

    const get = await harness.callTool("kea_reservation_get", {
      mac: "02:00:00:00:00:AA",
    });
    assert.equal(get.isError, false, get.text);
    assert.equal(get.json.count, 1);
    assert.equal(get.json.reservations[0].subnetId, 1);
    assert.equal(get.json.reservations[0].ip, "192.0.2.50");

    const none = await harness.callTool("kea_reservation_get", { mac: "02:00:00:00:00:ff" });
    assert.equal(none.json.count, 0);

    const bad = await harness.callTool("kea_reservation_get", {});
    assert.equal(bad.isError, true);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reservation add dry-run detects conflicts", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    hooks: { host_cmds: false },
    leases: MockKea.sampleLeases(),
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const outside = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "203.0.113.5",
      mac: "02:00:00:00:00:70",
    });
    assert.equal(outside.isError, false, outside.text);
    assert.ok(
      outside.json.conflicts.some((entry: string) => entry.includes("outside subnet")),
      JSON.stringify(outside.json.conflicts),
    );

    const duplicateIp = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.50",
      mac: "02:00:00:00:00:71",
    });
    assert.ok(
      duplicateIp.json.conflicts.some((entry: string) => entry.includes("duplicate") && entry.includes("ip")),
      JSON.stringify(duplicateIp.json.conflicts),
    );

    const duplicateMac = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.60",
      mac: "02:00:00:00:00:AA",
    });
    assert.ok(
      duplicateMac.json.conflicts.some((entry: string) => entry.includes("duplicate") && entry.includes("mac")),
      JSON.stringify(duplicateMac.json.conflicts),
    );

    const leased = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.101",
      mac: "02:00:00:00:00:72",
    });
    assert.ok(
      leased.json.conflicts.some((entry: string) => entry.includes("leased to another client")),
      JSON.stringify(leased.json.conflicts),
    );

    assert.equal(outside.json.path, "config");
    assert.equal(outside.json.commands[0].command, "config-test");
    assert.equal(outside.json.commands[1].command, "config-set");
    assert.equal(outside.json.commands[2].command, "config-write");
    assert.equal(typeof outside.json.confirmToken, "string");
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reservation add and delete apply through the config path with token and audit", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { hooks: { host_cmds: false } });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.70",
      mac: "02:00:00:00:00:70",
      hostname: "new-host",
    });
    assert.equal(plan.isError, false, plan.text);
    assert.equal(plan.json.dryRun, true);
    assert.deepEqual(plan.json.conflicts, []);
    assert.equal(plan.json.path, "config");

    const applied = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.70",
      mac: "02:00:00:00:00:70",
      hostname: "new-host",
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.applied, true);
    assert.equal(applied.json.path, "config");
    assert.equal(mock.configDoc.Dhcp4 !== undefined, true);
    const reservations = (mock.configDoc as any).Dhcp4.subnet4[0].reservations;
    assert.ok(
      reservations.some((entry: any) => entry["ip-address"] === "192.0.2.70"),
      JSON.stringify(reservations),
    );
    assert.equal(mock.configWriteCalls.length, 1);
    assert.ok(applied.json.backupId);
    assert.ok(existsSync(join(dir, "backups", "main", `${applied.json.backupId}`)));

    const audit = readAudit(dir);
    const appliedEntry = audit.find(
      (entry) => entry.tool === "kea_reservation_add" && entry.applied === true,
    );
    assert.ok(appliedEntry);
    assert.equal(appliedEntry.server, "main");
    assert.ok(appliedEntry.before !== undefined);
    assert.ok(appliedEntry.after !== undefined);
    assert.ok(appliedEntry.result !== undefined);
    assert.equal(typeof appliedEntry.time, "string");

    const deletePlan = await harness.callTool("kea_reservation_delete", {
      subnetId: 1,
      identify: { mac: "02:00:00:00:00:70" },
    });
    assert.equal(deletePlan.isError, false, deletePlan.text);
    assert.deepEqual(deletePlan.json.conflicts, []);
    const deleteApplied = await harness.callTool("kea_reservation_delete", {
      subnetId: 1,
      identify: { mac: "02:00:00:00:00:70" },
      dryRun: false,
      confirmToken: deletePlan.json.confirmToken,
    });
    assert.equal(deleteApplied.isError, false, deleteApplied.text);
    const afterDelete = (mock.configDoc as any).Dhcp4.subnet4[0].reservations;
    assert.ok(!afterDelete.some((entry: any) => entry["ip-address"] === "192.0.2.70"));
    assert.equal(mock.configWriteCalls.length, 2);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("reservation tools use host_cmds when loaded and a hosts database is configured", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    hooks: { host_cmds: true },
    hostsDatabase: true,
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.71",
      mac: "02:00:00:00:00:71",
      hostname: "host-71",
    });
    assert.equal(plan.isError, false, plan.text);
    assert.equal(plan.json.path, "host_cmds");
    assert.equal(plan.json.commands[0].command, "reservation-add");
    assert.equal(plan.json.commands[0].arguments.reservation["ip-address"], "192.0.2.71");

    const applied = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.71",
      mac: "02:00:00:00:00:71",
      hostname: "host-71",
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.path, "host_cmds");
    assert.ok(
      mock.hostReservations.some((entry) => entry["ip-address"] === "192.0.2.71"),
    );

    const updatePlan = await harness.callTool("kea_reservation_update", {
      subnetId: 1,
      identify: { ip: "192.0.2.71" },
      changes: { hostname: "renamed-host" },
    });
    assert.equal(updatePlan.isError, false, updatePlan.text);
    assert.equal(updatePlan.json.commands[0].command, "reservation-update");
    const updated = await harness.callTool("kea_reservation_update", {
      subnetId: 1,
      identify: { ip: "192.0.2.71" },
      changes: { hostname: "renamed-host" },
      dryRun: false,
      confirmToken: updatePlan.json.confirmToken,
    });
    assert.equal(updated.isError, false, updated.text);
    const updatedReservation = mock.hostReservations.find(
      (entry) => entry["ip-address"] === "192.0.2.71",
    );
    assert.equal(updatedReservation?.hostname, "renamed-host");

    const deletePlan = await harness.callTool("kea_reservation_delete", {
      subnetId: 1,
      identify: { ip: "192.0.2.71" },
    });
    assert.equal(deletePlan.isError, false, deletePlan.text);
    assert.equal(deletePlan.json.commands[0].command, "reservation-del");
    assert.equal(deletePlan.json.commands[0].arguments["ip-address"], "192.0.2.71");
    const deleted = await harness.callTool("kea_reservation_delete", {
      subnetId: 1,
      identify: { ip: "192.0.2.71" },
      dryRun: false,
      confirmToken: deletePlan.json.confirmToken,
    });
    assert.equal(deleted.isError, false, deleted.text);
    assert.ok(!mock.hostReservations.some((entry) => entry["ip-address"] === "192.0.2.71"));
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("confirmToken rejects missing, expired, changed and mismatched requests", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { hooks: { host_cmds: false } });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const baseArgs = {
      subnetId: 1,
      ip: "192.0.2.72",
      mac: "02:00:00:00:00:72",
    };
    const plan = await harness.callTool("kea_reservation_add", baseArgs);
    assert.deepEqual(plan.json.conflicts, []);

    const missingToken = await harness.callTool("kea_reservation_add", {
      ...baseArgs,
      dryRun: false,
    });
    assert.equal(missingToken.isError, true);
    assert.match(missingToken.text, /confirmToken is required/);

    const expiredToken = createConfirmToken(harness.ctx.tokenSecret, {
      tool: "kea_reservation_add",
      server: "main",
      service: "dhcp4",
      action: "add",
      argsHash: "x",
      stateHash: "y",
      expiresAt: Date.now() - 1000,
    });
    const expired = await harness.callTool("kea_reservation_add", {
      ...baseArgs,
      dryRun: false,
      confirmToken: expiredToken,
    });
    assert.equal(expired.isError, true);
    assert.match(expired.text, /expired/);

    const mismatched = await harness.callTool("kea_reservation_add", {
      subnetId: 1,
      ip: "192.0.2.73",
      mac: "02:00:00:00:00:72",
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(mismatched.isError, true);
    assert.match(mismatched.text, /does not match/);

    // Change state: add a reservation directly to the configuration.
    (mock.configDoc as any).Dhcp4.subnet4[0].reservations.push({
      "hw-address": "02:00:00:00:00:98",
      "ip-address": "192.0.2.98",
    });
    const stale = await harness.callTool("kea_reservation_add", {
      ...baseArgs,
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(stale.isError, true);
    assert.match(stale.text, /state changed since the dry run/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("conflicts reject apply even with a matching token", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    hooks: { host_cmds: false },
    leases: MockKea.sampleLeases(),
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const args = {
      subnetId: 1,
      ip: "192.0.2.101",
      mac: "02:00:00:00:00:77",
    };
    const plan = await harness.callTool("kea_reservation_add", args);
    assert.ok(plan.json.conflicts.length > 0);
    const applied = await harness.callTool("kea_reservation_add", {
      ...args,
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(applied.isError, true);
    assert.match(applied.text, /conflicts/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("write tools are not registered when allowWrites is false", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { hooks: { host_cmds: false } });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-res-"));
  const config = makeConfig(url, dir);
  config.allowWrites = false;
  const harness: TestHarness = await createHarness(config);
  try {
    const listed = await harness.client.listTools();
    const names = listed.tools.map((tool) => tool.name);
    assert.ok(!names.includes("kea_reservation_add"));
    assert.ok(!names.includes("kea_reservation_update"));
    assert.ok(!names.includes("kea_reservation_delete"));
    assert.ok(!names.includes("kea_config_apply"));
    assert.ok(!names.includes("kea_config_rollback"));
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

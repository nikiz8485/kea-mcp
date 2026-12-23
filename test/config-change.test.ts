import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppConfig } from "../src/config.js";
import { analyzeRisks } from "../src/kea/change.js";
import { normalizeLease } from "../src/kea/data.js";
import { applyJsonPatch, diffJson } from "../src/kea/json.js";
import { createHarness } from "./mcp-helper.js";
import { MockKea } from "./mock-kea.js";

function makeConfig(url: string, dir: string): AppConfig {
  return {
    servers: { main: { dhcp4: url } },
    allowWrites: true,
    auditLog: join(dir, "audit.jsonl"),
    backupDir: join(dir, "backups"),
  };
}

test("JSON Patch edge cases", () => {
  const doc = {
    a: { "b/c": 1, "d~e": 2, list: ["x", "y"] },
  };
  const added = applyJsonPatch(doc, [
    { op: "add", path: "/a/list/-", value: "z" },
    { op: "add", path: "/a/list/1", value: "inserted" },
    { op: "replace", path: "/a/b~1c", value: 10 },
    { op: "test", path: "/a/d~0e", value: 2 },
  ]) as any;
  assert.deepEqual(added.a.list, ["x", "inserted", "y", "z"]);
  assert.equal(added.a["b/c"], 10);
  // original is untouched
  assert.equal((doc as any).a["b/c"], 1);
  assert.deepEqual((doc as any).a.list, ["x", "y"]);

  const moved = applyJsonPatch(doc, [
    { op: "move", from: "/a/list/0", path: "/a/moved" },
    { op: "copy", from: "/a/moved", path: "/a/copy" },
    { op: "remove", path: "/a/d~0e" },
  ]) as any;
  assert.equal(moved.a.moved, "x");
  assert.equal(moved.a.copy, "x");
  assert.deepEqual(moved.a.list, ["y"]);
  assert.equal("d~e" in moved.a, false);

  assert.throws(
    () => applyJsonPatch(doc, [{ op: "replace", path: "/a/list/5", value: 1 }]),
    /out of bounds/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "add", path: "/a/list/5", value: 1 }]),
    /out of bounds/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "add", path: "/a/list/1bad", value: 1 }]),
    /invalid array index/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "remove", path: "/a/missing" }]),
    /does not exist/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "move", from: "/a", path: "/a/child" }]),
    /own child/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "test", path: "/a/b~1c", value: 2 }]),
    /does not match/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "add", path: "no-slash", value: 1 }]),
    /invalid JSON Pointer/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "bogus", path: "/a" }]),
    /unsupported op/,
  );
  assert.throws(
    () => applyJsonPatch(doc, [{ op: "remove" }]),
    /missing string "path"/,
  );
  assert.throws(() => applyJsonPatch(doc, "nope"), /must be an array/);
});

test("diffJson produces readable entries", () => {
  const diff = diffJson(
    { Dhcp4: { "valid-lifetime": 1800, subnet4: [{ id: 1, pools: [{ pool: "a - b" }] }] } },
    { Dhcp4: { "valid-lifetime": 3600, subnet4: [{ id: 1, pools: [{ pool: "a - c" }] }] } },
  );
  const text = diff.join("\n");
  assert.match(text, /~ \/Dhcp4\/valid-lifetime: 1800 -> 3600/);
  assert.match(text, /~ \/Dhcp4\/subnet4\/0\/pools\/0\/pool: "a - b" -> "a - c"/);
});

test("analyzeRisks reports removed subnet, pool shrink, id change and overlap", () => {
  const before = {
    Dhcp4: {
      subnet4: [
        { id: 1, subnet: "192.0.2.0/24", pools: [{ pool: "192.0.2.100 - 192.0.2.120" }] },
        { id: 2, subnet: "198.51.100.0/24", pools: [{ pool: "198.51.100.100 - 198.51.100.120" }] },
      ],
    },
  };
  const leases = MockKea.sampleLeases().map((lease) => normalizeLease(lease, before, "dhcp4"));

  const removed = analyzeRisks(
    before,
    { Dhcp4: { subnet4: [{ id: 1, subnet: "192.0.2.0/24", pools: [{ pool: "192.0.2.100 - 192.0.2.120" }] }] } },
    "dhcp4",
    leases,
  );
  assert.ok(!removed.some((risk) => risk.includes("removing subnet 1")));
  assert.ok(removed.some((risk) => risk.includes("removing subnet 2")) === false);

  const removedWithLeases = analyzeRisks(
    { Dhcp4: { subnet4: [{ id: 1, subnet: "192.0.2.0/24", pools: [{ pool: "192.0.2.100 - 192.0.2.120" }] }] } },
    { Dhcp4: { subnet4: [] } },
    "dhcp4",
    leases,
  );
  assert.ok(removedWithLeases.some((risk) => risk.includes("removing subnet 1") && risk.includes("3 active lease")));

  const shrunk = analyzeRisks(
    before,
    {
      Dhcp4: {
        subnet4: [
          { id: 1, subnet: "192.0.2.0/24", pools: [{ pool: "192.0.2.100 - 192.0.2.100" }] },
          { id: 2, subnet: "198.51.100.0/24", pools: [{ pool: "198.51.100.100 - 198.51.100.120" }] },
        ],
      },
    },
    "dhcp4",
    leases,
  );
  assert.ok(shrunk.some((risk) => risk.includes("leaves 3 active lease")));

  const idChanged = analyzeRisks(
    { Dhcp4: { subnet4: [{ id: 1, subnet: "192.0.2.0/24", pools: [] }] } },
    { Dhcp4: { subnet4: [{ id: 7, subnet: "192.0.2.0/24", pools: [] }] } },
    "dhcp4",
    [],
  );
  assert.ok(idChanged.some((risk) => risk.includes("changes id from 1 to 7")));

  const overlap = analyzeRisks(
    { Dhcp4: { subnet4: [{ id: 1, subnet: "192.0.2.0/24", pools: [] }] } },
    {
      Dhcp4: {
        subnet4: [
          { id: 1, subnet: "192.0.2.0/24", pools: [] },
          { id: 2, subnet: "192.0.2.128/25", pools: [] },
        ],
      },
    },
    "dhcp4",
    [],
  );
  assert.ok(overlap.some((risk) => risk.includes("overlap")));
});

test("kea_config_plan rejects invalid changes with config-test", async () => {
  const mock = new MockKea(MockKea.baseConfig());
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const invalid = await harness.callTool("kea_config_plan", {
      patch: [{ op: "add", path: "/Dhcp4/definitely-invalid-parameter", value: true }],
    });
    assert.equal(invalid.isError, true);
    assert.match(invalid.text, /config-test rejected the change/);
    assert.match(invalid.text, /definitely-invalid-parameter/);

    const noChange = await harness.callTool("kea_config_plan", {
      patch: [{ op: "replace", path: "/Dhcp4/valid-lifetime", value: 1800 }],
    });
    assert.equal(noChange.isError, true);
    assert.match(noChange.text, /does not modify/);

    const empty = await harness.callTool("kea_config_plan", {});
    assert.equal(empty.isError, true);
    assert.match(empty.text, /non-empty patch or ops/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("config plan, apply, backups and rollback by id", async () => {
  const mock = new MockKea(MockKea.baseConfig());
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_config_plan", {
      ops: [{ type: "set_lifetime", lifetime: 3600 }],
    });
    assert.equal(plan.isError, false, plan.text);
    assert.ok(plan.json.planId);
    assert.equal(plan.json.configTest.ok, true);
    assert.ok(plan.json.diff.some((line: string) => line.includes("1800 -> 3600")));
    assert.deepEqual(plan.json.risks, []);
    assert.equal(mock.configDoc.Dhcp4 && (mock.configDoc as any).Dhcp4["valid-lifetime"], 1800);

    const applied = await harness.callTool("kea_config_apply", {
      planId: plan.json.planId,
      persist: true,
    });
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.applied, true);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 3600);
    assert.equal(mock.configWriteCalls.length, 1);
    assert.ok(applied.json.backupId);

    const backups = await harness.callTool("kea_config_backups", {});
    assert.equal(backups.isError, false, backups.text);
    assert.ok(
      backups.json.backups.some((entry: any) => entry.id === applied.json.backupId),
      JSON.stringify(backups.json.backups),
    );

    const rollback = await harness.callTool("kea_config_rollback", {
      backupId: applied.json.backupId,
      persist: true,
    });
    assert.equal(rollback.isError, false, rollback.text);
    assert.equal(rollback.json.applied, true);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 1800);
    assert.equal(mock.configWriteCalls.length, 2);

    const badId = await harness.callTool("kea_config_rollback", { backupId: "../evil.json" });
    assert.equal(badId.isError, true);
    assert.match(badId.text, /invalid backup id/);

    const missingId = await harness.callTool("kea_config_rollback", { backupId: "nope.json" });
    assert.equal(missingId.isError, true);
    assert.match(missingId.text, /not found/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("apply refuses a stale plan when the configuration changed", async () => {
  const mock = new MockKea(MockKea.baseConfig());
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_config_plan", {
      patch: [{ op: "replace", path: "/Dhcp4/valid-lifetime", value: 2400 }],
    });
    assert.equal(plan.isError, false, plan.text);
    (mock.configDoc as any).Dhcp4["valid-lifetime"] = 999;

    const stale = await harness.callTool("kea_config_apply", {
      planId: plan.json.planId,
      persist: false,
    });
    assert.equal(stale.isError, true);
    assert.match(stale.text, /configuration changed since the plan/);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 999);
    assert.equal(mock.configSetCount, 0);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("failed verification triggers automatic rollback to the backup", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { failVerificationOnce: true });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_config_plan", {
      ops: [{ type: "set_lifetime", lifetime: 2400 }],
    });
    assert.equal(plan.isError, false, plan.text);

    const applied = await harness.callTool("kea_config_apply", {
      planId: plan.json.planId,
      persist: false,
    });
    assert.equal(applied.isError, true);
    assert.match(applied.text, /verification after config-set failed/);
    assert.match(applied.text, /automatic rollback to the backup succeeded/);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 1800);
    assert.equal(mock.configSetCount, 2);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("persist false skips config-write and high-level ops build subnets/options", async () => {
  const mock = new MockKea(MockKea.baseConfig());
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const plan = await harness.callTool("kea_config_plan", {
      ops: [
        {
          type: "add_subnet",
          id: 2,
          subnet: "198.51.100.0/24",
          pools: ["198.51.100.100 - 198.51.100.110"],
          options: { routers: "198.51.100.1", "domain-name-servers": "198.51.100.53" },
        },
        {
          type: "set_option",
          subnetId: 1,
          name: "domain-name",
          value: "example.test",
        },
        { type: "edit_pool", subnetId: 2, pools: ["198.51.100.100 - 198.51.100.105"] },
      ],
    });
    assert.equal(plan.isError, false, plan.text);
    const applied = await harness.callTool("kea_config_apply", {
      planId: plan.json.planId,
      persist: false,
    });
    assert.equal(applied.isError, false, applied.text);
    assert.equal(mock.configWriteCalls.length, 0);
    assert.equal(applied.json.persisted.requested, false);
    const subnets = (mock.configDoc as any).Dhcp4.subnet4;
    assert.equal(subnets.length, 2);
    assert.equal(subnets[1].id, 2);
    // Kea normalises "a - b" to "a-b"
    assert.deepEqual(
      subnets[1].pools.map((entry: any) => entry.pool),
      ["198.51.100.100-198.51.100.105"],
    );
    assert.equal(subnets[1]["dhcp-socket-type"], undefined);
    assert.ok(
      subnets[1]["option-data"].some(
        (entry: any) => entry.name === "routers" && entry.data === "198.51.100.1",
      ),
    );
    assert.ok(
      subnets[0]["option-data"].some(
        (entry: any) => entry.name === "domain-name" && entry.data === "example.test",
      ),
    );
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("plan includes risk notes for dangerous changes", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { leases: MockKea.sampleLeases() });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    const shrink = await harness.callTool("kea_config_plan", {
      ops: [{ type: "edit_pool", subnetId: 1, pools: ["192.0.2.100 - 192.0.2.100"] }],
    });
    assert.equal(shrink.isError, false, shrink.text);
    assert.ok(
      shrink.json.risks.some((risk: string) => risk.includes("leaves") && risk.includes("active lease")),
      JSON.stringify(shrink.json.risks),
    );

    const overlap = await harness.callTool("kea_config_plan", {
      ops: [
        {
          type: "add_subnet",
          id: 2,
          subnet: "192.0.2.128/25",
          pools: ["192.0.2.200 - 192.0.2.210"],
        },
      ],
    });
    assert.equal(overlap.isError, false, overlap.text);
    assert.ok(
      overlap.json.risks.some((risk: string) => risk.includes("overlap")),
      JSON.stringify(overlap.json.risks),
    );

    const remove = await harness.callTool("kea_config_plan", {
      patch: [{ op: "remove", path: "/Dhcp4/subnet4/0" }],
    });
    assert.equal(remove.isError, false, remove.text);
    assert.ok(
      remove.json.risks.some((risk: string) => risk.includes("removing subnet 1")),
      JSON.stringify(remove.json.risks),
    );
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

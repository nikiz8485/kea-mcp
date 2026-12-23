import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppConfig } from "../src/config.js";
import { applyHighLevelOps } from "../src/kea/change.js";
import { applyConfigWithRollback } from "../src/kea/configflow.js";
import { KeaCommandError, type KeaClient, type KeaResult } from "../src/kea/client.js";
import { normalizeLease } from "../src/kea/data.js";
import { hashJson } from "../src/kea/json.js";
import { createHarness, type TestHarness } from "./mcp-helper.js";
import { MockKea, type MockKeaOptions } from "./mock-kea.js";

function makeConfig(url: string, dir: string): AppConfig {
  return {
    servers: { main: { dhcp4: url } },
    allowWrites: true,
    auditLog: join(dir, "audit.jsonl"),
    backupDir: join(dir, "backups"),
  };
}

async function withMock(
  config: Record<string, unknown>,
  options: MockKeaOptions,
  run: (ctx: { mock: MockKea; harness: TestHarness; dir: string }) => Promise<void>,
): Promise<void> {
  const mock = new MockKea(config, options);
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-real-"));
  const harness = await createHarness(makeConfig(url, dir));
  try {
    await run({ mock, harness, dir });
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
}

function sharedNetworkConfig(): Record<string, unknown> {
  const config = MockKea.baseConfig();
  (config as any).Dhcp4["shared-networks"] = [
    {
      name: "net-a",
      subnet4: [
        {
          id: 5,
          subnet: "10.5.0.0/24",
          pools: [{ pool: "10.5.0.10 - 10.5.0.20" }],
          reservations: [{ "hw-address": "02:00:00:00:05:aa", "ip-address": "10.5.0.5" }],
        },
      ],
    },
  ];
  return config;
}

async function applyOps(harness: TestHarness, ops: unknown[], persist = false) {
  const plan = await harness.callTool("kea_config_plan", { ops });
  assert.equal(plan.isError, false, plan.text);
  const applied = await harness.callTool("kea_config_apply", { planId: plan.json.planId, persist });
  return { plan, applied };
}

test("add_subnet apply is not rolled back although Kea adds defaults", async () => {
  await withMock(MockKea.baseConfig(), {}, async ({ mock, harness }) => {
    const { plan, applied } = await applyOps(harness, [
      { type: "add_subnet", id: 2, subnet: "10.9.0.0/24", pools: ["10.9.0.10 - 10.9.0.20"] },
    ]);
    assert.ok(!plan.json.diff.some((line: string) => line.includes("hash")));
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.applied, true);
    assert.equal(applied.json.verify.hashMatches, true);
    assert.equal(applied.json.verify.method, "kea-hash");
    assert.equal(mock.configSetCount, 1);
    const subnet = (mock.configDoc as any).Dhcp4.subnet4[1];
    assert.equal(subnet.pools[0].pool, "10.9.0.10-10.9.0.20");
    assert.equal(subnet["dhcp-socket-type"], undefined);
    // afterHash is derived from the running configuration, which has Kea's defaults
    assert.equal(applied.json.afterHash, hashJson(mock.configDoc));
  });
});

test("a config-get hash that differs from the config-set hash triggers a rollback", async () => {
  await withMock(MockKea.baseConfig(), { badSetHashOnce: true }, async ({ mock, harness }) => {
    const { applied } = await applyOps(harness, [{ type: "set_lifetime", lifetime: 3600 }]);
    assert.equal(applied.isError, true);
    assert.match(applied.text, /different configuration hash than config-set/);
    assert.match(applied.text, /automatic rollback to the backup succeeded/);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 1800);
    assert.equal(mock.configSetCount, 2);
  });
});

test("without a Kea hash the verification falls back to a changed running configuration", async () => {
  await withMock(MockKea.baseConfig(), { noHash: true }, async ({ mock, harness }) => {
    const { applied } = await applyOps(harness, [{ type: "set_lifetime", lifetime: 3600 }]);
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.verify.method, "changed");
    assert.equal(applied.json.verify.hashMatches, true);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 3600);
  });
});

function stubClient(handler: (command: string, args?: object) => KeaResult): KeaClient {
  return {
    async command(service, command, args) {
      const result = handler(command, args);
      if (result.result === 1) {
        throw new KeaCommandError(service, command, 1, result.text, `Kea command ${command} failed`);
      }
      return result;
    },
  };
}

test("rolledBack is false when the automatic rollback fails", async () => {
  const doc = { Dhcp4: { "valid-lifetime": 1800 } };
  let sets = 0;
  const client = stubClient((command) => {
    if (command === "config-get") return { result: 0, arguments: doc };
    if (command === "config-test") return { result: 0 };
    if (command === "config-set") {
      sets += 1;
      return sets === 1 ? { result: 0 } : { result: 1, text: "restore refused" };
    }
    return { result: 0 };
  });
  const outcome = await applyConfigWithRollback(
    client,
    "dhcp4",
    { Dhcp4: { "valid-lifetime": 3600 } },
    { before: doc, persist: false },
  );
  assert.equal(outcome.applied, false);
  assert.equal(outcome.verify?.method, "changed");
  assert.equal(outcome.verify?.hashMatches, false);
  assert.equal(outcome.rolledBack, false);
  assert.equal(outcome.rollbackOk, false);
  assert.match(outcome.error ?? "", /automatic rollback failed/);
});

test("a hash inside an old backup file is stripped before the restore", async () => {
  await withMock(MockKea.baseConfig(), {}, async ({ mock, harness, dir }) => {
    const backupDir = join(dir, "backups", "main");
    mkdirSync(backupDir, { recursive: true });
    const old = JSON.parse(JSON.stringify(mock.configDoc));
    old.Dhcp4["valid-lifetime"] = 1200;
    old.Dhcp4.subnet4[0]["valid-lifetime"] = 1200;
    old.Dhcp4.subnet4[0]["min-valid-lifetime"] = 1200;
    old.Dhcp4.subnet4[0]["max-valid-lifetime"] = 1200;
    old.hash = "ABCDEF";
    writeFileSync(
      join(backupDir, "old-version.json"),
      JSON.stringify({ server: "main", service: "dhcp4", createdAt: new Date().toISOString(), config: old }),
    );
    const result = await harness.callTool("kea_config_rollback", {
      backupId: "old-version.json",
      persist: false,
    });
    assert.equal(result.isError, false, result.text);
    assert.equal((mock.configDoc as any).Dhcp4["valid-lifetime"], 1200);
    assert.equal(result.json.afterHash, hashJson(mock.configDoc));
  });
});

test("host_cmds without a hosts database writes through the config path", async () => {
  await withMock(MockKea.baseConfig(), { hooks: { host_cmds: true } }, async ({ mock, harness }) => {
    const args = { subnetId: 1, ip: "192.0.2.80", mac: "02:00:00:00:00:80", hostname: "h80" };
    const plan = await harness.callTool("kea_reservation_add", args);
    assert.equal(plan.isError, false, plan.text);
    assert.equal(plan.json.path, "config");
    assert.equal(plan.json.commands[0].command, "config-test");
    assert.equal(plan.json.planned.reservation["subnet-id"], undefined);
    const applied = await harness.callTool("kea_reservation_add", {
      ...args,
      dryRun: false,
      confirmToken: plan.json.confirmToken,
    });
    assert.equal(applied.isError, false, applied.text);
    assert.equal(applied.json.path, "config");
    const written = (mock.configDoc as any).Dhcp4.subnet4[0].reservations.find(
      (entry: any) => entry["ip-address"] === "192.0.2.80",
    );
    assert.ok(written);
    assert.equal(written["subnet-id"], undefined);
    assert.ok(!mock.commands.some((entry) => entry.command === "reservation-add"));
    assert.ok(applied.json.result.verify.verify.hashMatches);
  });
});

test("update and delete of a config-file reservation use the config path even with a hosts database", async () => {
  await withMock(
    MockKea.baseConfig(),
    { hooks: { host_cmds: true }, hostsDatabase: true },
    async ({ mock, harness }) => {
      const identify = { mac: "02:00:00:00:00:aa" };
      const plan = await harness.callTool("kea_reservation_update", {
        subnetId: 1,
        identify,
        changes: { hostname: "renamed" },
      });
      assert.equal(plan.isError, false, plan.text);
      assert.equal(plan.json.path, "config");
      assert.deepEqual(plan.json.conflicts, []);
      const applied = await harness.callTool("kea_reservation_update", {
        subnetId: 1,
        identify,
        changes: { hostname: "renamed" },
        dryRun: false,
        confirmToken: plan.json.confirmToken,
      });
      assert.equal(applied.isError, false, applied.text);
      const entries = (mock.configDoc as any).Dhcp4.subnet4[0].reservations;
      assert.equal(entries.length, 1);
      assert.equal(entries[0].hostname, "renamed");
      assert.equal(entries[0]["subnet-id"], undefined);
      assert.ok(!mock.commands.some((entry) => entry.command === "reservation-update"));

      const delPlan = await harness.callTool("kea_reservation_delete", { subnetId: 1, identify });
      assert.equal(delPlan.json.path, "config");
      const deleted = await harness.callTool("kea_reservation_delete", {
        subnetId: 1,
        identify,
        dryRun: false,
        confirmToken: delPlan.json.confirmToken,
      });
      assert.equal(deleted.isError, false, deleted.text);
      assert.equal((mock.configDoc as any).Dhcp4.subnet4[0].reservations.length, 0);
    },
  );
});

test("host_cmds with a hosts database deletes with subnet-id and ip-address only", async () => {
  await withMock(
    MockKea.baseConfig(),
    {
      hooks: { host_cmds: true },
      hostsDatabase: true,
      hostReservations: [
        { "subnet-id": 1, "hw-address": "02:00:00:00:00:c1", "ip-address": "192.0.2.90", hostname: "db-host" },
      ],
    },
    async ({ mock, harness }) => {
      const identify = { mac: "02:00:00:00:00:c1" };
      const plan = await harness.callTool("kea_reservation_delete", { subnetId: 1, identify });
      assert.equal(plan.isError, false, plan.text);
      assert.equal(plan.json.path, "host_cmds");
      assert.deepEqual(plan.json.commands[0].arguments, { "subnet-id": 1, "ip-address": "192.0.2.90" });
      const deleted = await harness.callTool("kea_reservation_delete", {
        subnetId: 1,
        identify,
        dryRun: false,
        confirmToken: plan.json.confirmToken,
      });
      assert.equal(deleted.isError, false, deleted.text);
      assert.equal(deleted.json.path, "host_cmds");
      assert.equal(mock.hostReservations.length, 0);
    },
  );
});

test("a non-zero result of reservation-del is an error and is not audited as applied", async () => {
  await withMock(
    MockKea.baseConfig(),
    {
      hooks: { host_cmds: true },
      hostsDatabase: true,
      hostReservations: [
        { "subnet-id": 1, "hw-address": "02:00:00:00:00:c1", "ip-address": "192.0.2.90" },
      ],
      failCommand: { command: "reservation-del", result: 3 },
    },
    async ({ harness, dir }) => {
      const identify = { ip: "192.0.2.90" };
      const plan = await harness.callTool("kea_reservation_delete", { subnetId: 1, identify });
      const deleted = await harness.callTool("kea_reservation_delete", {
        subnetId: 1,
        identify,
        dryRun: false,
        confirmToken: plan.json.confirmToken,
      });
      assert.equal(deleted.isError, true);
      assert.match(deleted.text, /reservation-del returned result 3/);
      let audit = "";
      try {
        audit = readFileSync(join(dir, "audit.jsonl"), "utf8");
      } catch {
        // no audit file means nothing was logged
      }
      assert.ok(!audit.includes('"applied":true'));
    },
  );
});

test("reservations are read over several pages and include config and database hosts", async () => {
  const hosts = Array.from({ length: 5 }, (_, index) => ({
    "subnet-id": 1,
    "hw-address": `02:00:00:00:01:0${index}`,
    "ip-address": `192.0.2.${60 + index}`,
  }));
  await withMock(
    MockKea.baseConfig(),
    { hooks: { host_cmds: true }, hostsDatabase: true, hostReservations: hosts, maxPageSize: 2 },
    async ({ mock, harness }) => {
      const list = await harness.callTool("kea_reservations_list", { subnetId: 1, limit: 100 });
      assert.equal(list.isError, false, list.text);
      assert.equal(list.json.source, "host_cmds");
      assert.equal(list.json.total, 6);
      const pages = mock.commands.filter((entry) => entry.command === "reservation-get-page");
      assert.ok(pages.length >= 4, `expected at least 4 page requests, got ${pages.length}`);
      for (const page of pages) {
        const pageArgs = page.arguments as Record<string, unknown>;
        assert.ok("from" in pageArgs && "source-index" in pageArgs);
      }
      // a conflict with a database host is detected
      const dup = await harness.callTool("kea_reservation_add", {
        subnetId: 1,
        ip: "192.0.2.62",
        mac: "02:00:00:00:09:09",
      });
      assert.ok(dup.json.conflicts.some((entry: string) => entry.includes("duplicate")));
    },
  );
});

test("an empty hostname is not a duplicate", async () => {
  const config = MockKea.baseConfig();
  (config as any).Dhcp4.subnet4[0].reservations.push(
    { "hw-address": "02:00:00:00:00:b1", "ip-address": "192.0.2.61" },
    { "hw-address": "02:00:00:00:00:b2", "ip-address": "192.0.2.62" },
  );
  await withMock(config, {}, async ({ harness }) => {
    const plan = await harness.callTool("kea_reservation_update", {
      subnetId: 1,
      identify: { mac: "02:00:00:00:00:b1" },
      changes: { ip: "192.0.2.63" },
    });
    assert.equal(plan.isError, false, plan.text);
    assert.deepEqual(plan.json.conflicts, []);
  });
});

test("set_lifetime for one subnet keeps min and max consistent", async () => {
  await withMock(MockKea.baseConfig(), {}, async ({ mock, harness }) => {
    const { applied } = await applyOps(harness, [{ type: "set_lifetime", subnetId: 1, lifetime: 2400 }]);
    assert.equal(applied.isError, false, applied.text);
    const doc = mock.configDoc as any;
    assert.equal(doc.Dhcp4["valid-lifetime"], 1800);
    const subnet = doc.Dhcp4.subnet4[0];
    assert.equal(subnet["valid-lifetime"], 2400);
    assert.equal(subnet["min-valid-lifetime"], 2400);
    assert.equal(subnet["max-valid-lifetime"], 2400);
  });
});

test("a global set_lifetime follows into subnets and reports subnets with their own value", async () => {
  const config = MockKea.baseConfig();
  (config as any).Dhcp4.subnet4.push({
    id: 2,
    subnet: "198.51.100.0/24",
    pools: [{ pool: "198.51.100.10 - 198.51.100.20" }],
    "valid-lifetime": 900,
  });
  await withMock(config, {}, async ({ mock, harness }) => {
    const plan = await harness.callTool("kea_config_plan", {
      ops: [{ type: "set_lifetime", lifetime: 3600 }],
    });
    assert.equal(plan.isError, false, plan.text);
    assert.ok(
      plan.json.risks.some((risk: string) => risk.includes("subnet 2") && risk.includes("900")),
      JSON.stringify(plan.json.risks),
    );
    const applied = await harness.callTool("kea_config_apply", {
      planId: plan.json.planId,
      persist: false,
    });
    assert.equal(applied.isError, false, applied.text);
    const doc = mock.configDoc as any;
    assert.equal(doc.Dhcp4["valid-lifetime"], 3600);
    assert.equal(doc.Dhcp4.subnet4[0]["valid-lifetime"], 3600);
    assert.equal(doc.Dhcp4.subnet4[0]["max-valid-lifetime"], 3600);
    assert.equal(doc.Dhcp4.subnet4[1]["valid-lifetime"], 900);
  });
});

test("set_lifetime widens only the violated bound when min and max differ", () => {
  const doc = {
    Dhcp4: {
      "valid-lifetime": 1800,
      subnet4: [
        {
          id: 1,
          subnet: "192.0.2.0/24",
          "valid-lifetime": 1800,
          "min-valid-lifetime": 600,
          "max-valid-lifetime": 3000,
        },
      ],
    },
  };
  const high = applyHighLevelOps(doc, "dhcp4", [{ type: "set_lifetime", subnetId: 1, lifetime: 4000 }]) as any;
  assert.equal(high.Dhcp4.subnet4[0]["min-valid-lifetime"], 600);
  assert.equal(high.Dhcp4.subnet4[0]["max-valid-lifetime"], 4000);
  const low = applyHighLevelOps(doc, "dhcp4", [{ type: "set_lifetime", subnetId: 1, lifetime: 300 }]) as any;
  assert.equal(low.Dhcp4.subnet4[0]["min-valid-lifetime"], 300);
  assert.equal(low.Dhcp4.subnet4[0]["max-valid-lifetime"], 3000);
  const inside = applyHighLevelOps(doc, "dhcp4", [{ type: "set_lifetime", subnetId: 1, lifetime: 2000 }]) as any;
  assert.equal(inside.Dhcp4.subnet4[0]["min-valid-lifetime"], 600);
  assert.equal(inside.Dhcp4.subnet4[0]["max-valid-lifetime"], 3000);
});

test("subnets inside shared-networks are seen by subnets, ops and reservations", async () => {
  await withMock(
    sharedNetworkConfig(),
    { hooks: { host_cmds: true } },
    async ({ mock, harness }) => {
      const subnets = await harness.callTool("kea_subnets", {});
      assert.equal(subnets.isError, false, subnets.text);
      assert.ok(subnets.json.subnets.some((entry: any) => entry.id === 5 && entry.reservations === 1));

      const dup = await harness.callTool("kea_config_plan", {
        ops: [{ type: "add_subnet", id: 5, subnet: "10.6.0.0/24" }],
      });
      assert.equal(dup.isError, true);
      assert.match(dup.text, /subnet id 5 already exists/);

      const { applied } = await applyOps(harness, [
        { type: "add_subnet", subnet: "10.6.0.0/24", pools: ["10.6.0.10 - 10.6.0.20"] },
        { type: "set_option", subnetId: 5, name: "routers", value: "10.5.0.1" },
        { type: "set_lifetime", subnetId: 5, lifetime: 2400 },
      ]);
      assert.equal(applied.isError, false, applied.text);
      const doc = mock.configDoc as any;
      assert.equal(doc.Dhcp4.subnet4[1].id, 6);
      const inner = doc.Dhcp4["shared-networks"][0].subnet4[0];
      assert.equal(inner["valid-lifetime"], 2400);
      assert.ok(inner["option-data"].some((entry: any) => entry.name === "routers"));

      const list = await harness.callTool("kea_reservations_list", { subnetId: 5 });
      assert.equal(list.isError, false, list.text);
      assert.equal(list.json.total, 1);

      const args = { subnetId: 5, ip: "10.5.0.7", mac: "02:00:00:00:05:07" };
      const plan = await harness.callTool("kea_reservation_add", args);
      assert.equal(plan.isError, false, plan.text);
      assert.equal(plan.json.path, "config");
      const added = await harness.callTool("kea_reservation_add", {
        ...args,
        dryRun: false,
        confirmToken: plan.json.confirmToken,
      });
      assert.equal(added.isError, false, added.text);
      assert.equal(
        (mock.configDoc as any).Dhcp4["shared-networks"][0].subnet4[0].reservations.length,
        2,
      );
    },
  );
});

test("normalizeLease reads valid-lft and keeps valid-lifetime as a fallback", () => {
  const real = normalizeLease({
    "ip-address": "192.0.2.5",
    cltt: 1000,
    "valid-lft": 1800,
    state: 0,
    "subnet-id": 1,
  });
  assert.equal(real.validLifetime, 1800);
  assert.equal(real.expiresAt, new Date(2800 * 1000).toISOString());
  const legacy = normalizeLease({ "ip-address": "192.0.2.6", cltt: 1000, "valid-lifetime": 60 });
  assert.equal(legacy.expiresAt, new Date(1060 * 1000).toISOString());
});

test("config-test rejects dhcp-socket-type inside a subnet like Kea", async () => {
  await withMock(MockKea.baseConfig(), {}, async ({ harness }) => {
    const socket = await harness.callTool("kea_config_plan", {
      patch: [{ op: "add", path: "/Dhcp4/subnet4/0/dhcp-socket-type", value: "udp" }],
    });
    assert.equal(socket.isError, true);
    assert.match(socket.text, /dhcp-socket-type/);
  });
});

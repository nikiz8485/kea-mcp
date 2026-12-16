import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { AppConfig } from "../src/config.js";
import { createHarness } from "./mcp-helper.js";
import { MockKea } from "./mock-kea.js";

function configFor(url: string, audit: string): AppConfig {
  return {
    servers: { main: { dhcp4: url } },
    allowWrites: false,
    auditLog: audit,
  };
}

test("kea_lease_find normalizes leases for ip, mac, hostname and client-id", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { leases: MockKea.sampleLeases() });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const expectedExpiry = new Date((1700000000 + 1800) * 1000).toISOString();

    const byIp = await harness.callTool("kea_lease_find", { ip: "192.0.2.101" });
    assert.equal(byIp.isError, false, byIp.text);
    assert.equal(byIp.json.count, 1);
    const lease = byIp.json.leases[0];
    assert.equal(lease.ip, "192.0.2.101");
    assert.equal(lease.mac, "02:00:00:00:00:01");
    assert.equal(lease.clientId, "01:02:00:00:00:00:00:01");
    assert.equal(lease.hostname, "client-1");
    assert.equal(lease.subnetId, 1);
    assert.equal(lease.prefix, "192.0.2.0/24");
    assert.equal(lease.state, "default");
    assert.equal(lease.validLifetime, 1800);
    assert.equal(lease.expiresAt, expectedExpiry);

    const byMac = await harness.callTool("kea_lease_find", { mac: "02:00:00:00:00:01" });
    assert.equal(byMac.json.count, 1);
    assert.equal(byMac.json.leases[0].ip, "192.0.2.101");

    const byHostname = await harness.callTool("kea_lease_find", { hostname: "client-2" });
    assert.equal(byHostname.json.count, 1);
    assert.equal(byHostname.json.leases[0].state, "default");

    const byClientId = await harness.callTool("kea_lease_find", {
      clientId: "01:02:00:00:00:00:00:01",
    });
    assert.equal(byClientId.json.count, 1);
    assert.equal(byClientId.json.leases[0].ip, "192.0.2.101");

    const missing = await harness.callTool("kea_lease_find", { ip: "192.0.2.250" });
    assert.equal(missing.isError, false);
    assert.equal(missing.json.count, 0);

    const noQuery = await harness.callTool("kea_lease_find", {});
    assert.equal(noQuery.isError, true);
    assert.match(noQuery.text, /exactly one/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_lease_find reports a clear message when lease_cmds is missing", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    leases: MockKea.sampleLeases(),
    hooks: { lease_cmds: false },
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const result = await harness.callTool("kea_lease_find", { ip: "192.0.2.101" });
    assert.equal(result.isError, true);
    assert.match(result.text, /lease_cmds/);
    assert.match(result.text, /hooks-libraries/);
    assert.match(result.text, /libdhcp_lease_cmds\.so/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_leases_list filters by state, applies limit and pages through results", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    leases: MockKea.sampleLeases(),
    maxPageSize: 1,
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const defaults = await harness.callTool("kea_leases_list", {
      subnetId: 1,
      state: "declined",
    });
    assert.equal(defaults.isError, false, defaults.text);
    assert.equal(defaults.json.matched, 1);
    assert.equal(defaults.json.leases[0].ip, "192.0.2.103");
    assert.equal(defaults.json.leases[0].state, "declined");

    const limited = await harness.callTool("kea_leases_list", { subnetId: 1, limit: 2 });
    assert.equal(limited.json.matched, 3);
    assert.equal(limited.json.returned, 2);
    assert.equal(limited.json.leases.length, 2);

    const all = await harness.callTool("kea_leases_list", { subnetId: 1, state: "any" });
    assert.equal(all.json.returned, 3);
    // 3 leases with maxPageSize=1 means 4 page requests: 3 data pages and one empty page
    const pageCalls = mock.commands.filter((entry) => entry.command === "lease4-get-page");
    assert.ok(pageCalls.length >= 3, `expected paging, got ${pageCalls.length} calls`);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_subnets reports utilization from stat-lease4-get", async () => {
  const mock = new MockKea(MockKea.baseConfig(), { leases: MockKea.sampleLeases() });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const result = await harness.callTool("kea_subnets", {});
    assert.equal(result.isError, false, result.text);
    assert.equal(result.json.statsSource, "stat_cmds");
    const subnet = result.json.subnets[0];
    assert.equal(subnet.id, 1);
    assert.equal(subnet.subnet, "192.0.2.0/24");
    assert.equal(subnet.reservations, 1);
    assert.deepEqual(subnet.pools, ["192.0.2.100 - 192.0.2.120"]);
    assert.deepEqual(subnet.utilization, {
      total: 21,
      assigned: 2,
      declined: 1,
      free: 18,
      percent: 14.3,
    });
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_subnets falls back to statistic-get-all", async () => {
  const mock = new MockKea(MockKea.baseConfig(), {
    statRows: null,
    statisticSamples: {
      "subnet[1].total-addresses": [[1700000000, 21]],
      "subnet[1].assigned-addresses": [[1700000000, 4]],
      "subnet[1].declined-addresses": [[1700000000, 1]],
    },
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const result = await harness.callTool("kea_subnets", {});
    assert.equal(result.isError, false, result.text);
    assert.equal(result.json.statsSource, "statistic-get-all");
    assert.deepEqual(result.json.subnets[0].utilization, {
      total: 21,
      assigned: 4,
      declined: 1,
      free: 16,
      percent: 23.8,
    });
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_find_free_ip skips leases and reservations", async () => {
  const config = MockKea.baseConfig();
  const dhcp4 = (config as any).Dhcp4;
  dhcp4.subnet4[0].reservations = [
    { "hw-address": "02:00:00:00:00:aa", "ip-address": "192.0.2.100", hostname: "reserved-host" },
  ];
  const mock = new MockKea(config, { leases: MockKea.sampleLeases() });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const result = await harness.callTool("kea_find_free_ip", { subnetId: 1, limit: 3 });
    assert.equal(result.isError, false, result.text);
    assert.deepEqual(result.json.free, ["192.0.2.104", "192.0.2.105", "192.0.2.106"]);
    assert.equal(result.json.usedLeases, 3);
    assert.equal(result.json.usedReservations, 1);

    const unknown = await harness.callTool("kea_find_free_ip", { subnetId: 9 });
    assert.equal(unknown.isError, true);
    assert.match(unknown.text, /subnet 9 not found/);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("kea_diagnose_client reports heuristic findings", async () => {
  const config = MockKea.baseConfig();
  const subnet = (config as any).Dhcp4.subnet4[0];
  subnet["require-client-classes"] = ["voip"];
  subnet.reservations.push({
    "hw-address": "02:00:00:00:00:bb",
    "ip-address": "192.0.2.50",
    hostname: "other-host",
  });
  const mock = new MockKea(config, {
    leases: MockKea.sampleLeases(),
    statRows: {
      columns: ["subnet-id", "total-addresses", "assigned-addresses", "declined-addresses"],
      rows: [[1, 21, 19, 2]],
    },
  });
  const url = await mock.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-leases-"));
  const harness = await createHarness(configFor(url, join(dir, "audit.jsonl")));
  try {
    const result = await harness.callTool("kea_diagnose_client", {
      mac: "02:00:00:00:00:99",
    });
    assert.equal(result.isError, false, result.text);
    assert.equal(result.json.heuristic, true);
    const codes = result.json.findings.map((finding: { code: string }) => finding.code);
    assert.ok(codes.includes("pool-exhausted"), JSON.stringify(codes));
    assert.ok(codes.includes("declined-addresses"), JSON.stringify(codes));
    assert.ok(codes.includes("client-class-required"), JSON.stringify(codes));
    assert.ok(codes.includes("reservation-ip-conflict"), JSON.stringify(codes));
    assert.ok(codes.includes("no-lease"), JSON.stringify(codes));
    assert.ok(result.json.summary.blockers >= 2);
  } finally {
    await harness.close();
    await mock.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

#!/usr/bin/env node
/**
 * End-to-end MCP test against the Docker Compose Kea servers.
 *
 * Starts dist/index.js over stdio with a temporary config that points at the
 * kea3 direct HTTP control socket and the kea2 Control Agent, then exercises
 * the main tools and prints a readable transcript.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "../..");
const serverEntry = join(repoRoot, "dist", "index.js");

const KEA3_URL = process.env.KEA3_URL ?? "http://127.0.0.1:8004";
const KEA2_URL = process.env.KEA2_URL ?? "http://127.0.0.1:8000";
// A server whose URL variable is set but empty is skipped.
const RUN_KEA3 = KEA3_URL !== "";
const RUN_KEA2 = KEA2_URL !== "";
if (!RUN_KEA3 && !RUN_KEA2) {
  console.error("both KEA3_URL and KEA2_URL are empty; nothing to test");
  process.exit(2);
}
const KEA_USER = process.env.KEA_USER ?? "kea";
const KEA_PASSWORD = process.env.KEA_PASSWORD ?? "kea-integration-pass";

let transcriptPath;
for (let i = 2; i < process.argv.length; i += 1) {
  if (process.argv[i] === "--transcript") {
    transcriptPath = process.argv[i + 1];
    i += 1;
  }
}

const transcriptLines = [];
function emit(text) {
  transcriptLines.push(text);
  process.stdout.write(`${text}\n`);
}

const tempDir = mkdtempSync(join(tmpdir(), "kea-mcp-e2e-"));
const configPath = join(tempDir, "kea-mcp.json");
const auditPath = join(tempDir, "audit.jsonl");
const backupDir = join(tempDir, "backups");

writeFileSync(
  configPath,
  `${JSON.stringify(
    {
      servers: {
        ...(RUN_KEA3
          ? { kea3: { dhcp4: KEA3_URL, auth: { user: KEA_USER, passwordEnv: "KEA_PASSWORD" } } }
          : {}),
        ...(RUN_KEA2
          ? { kea2: { controlAgent: KEA2_URL, auth: { user: KEA_USER, passwordEnv: "KEA_PASSWORD" } } }
          : {}),
      },
      allowWrites: true,
      auditLog: auditPath,
      backupDir,
    },
    null,
    2,
  )}\n`,
);

const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => typeof value === "string"),
);

const client = new Client({ name: "kea-mcp-e2e", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [serverEntry],
  env: {
    ...cleanEnv,
    KEA_MCP_CONFIG: configPath,
    KEA_PASSWORD,
    KEA_ALLOW_WRITES: "1",
  },
});

async function callTool(name, args, options = {}) {
  emit(`\n> ${name} ${JSON.stringify(args)}`);
  const result = await client.callTool({ name, arguments: args });
  const content = result.content ?? [];
  const first = content[0];
  assert.ok(first && first.type === "text" && typeof first.text === "string", `tool ${name} returned no text`);
  const text = first.text;
  const isError = result.isError === true;
  try {
    const parsed = JSON.parse(text);
    emit(JSON.stringify(parsed, null, 2));
  } catch {
    emit(text);
  }
  if (options.expectError === true) {
    assert.equal(isError, true, `${name} should have failed`);
    return { text, isError, json: undefined };
  }
  assert.equal(isError, false, `${name} failed: ${text}`);
  return { text, isError, json: JSON.parse(text) };
}

async function checkServer(serverName, options) {
  emit(`\n===== server ${serverName} (${options.description}) =====`);

  const servers = await callTool("kea_servers", { server: serverName });
  const serverInfo = servers.json.servers[0];
  assert.equal(serverInfo.name, serverName);
  assert.equal(serverInfo.reachable, true, `server ${serverName} is not reachable`);
  assert.ok(serverInfo.version, `server ${serverName} has no version`);

  const status = await callTool("kea_status", { server: serverName, service: "dhcp4" });
  assert.equal(status.json.result, 0);

  const subnets = await callTool("kea_subnets", { server: serverName, service: "dhcp4" });
  const subnet = subnets.json.subnets.find((entry) => entry.id === 1);
  assert.ok(subnet, "subnet 1 missing");
  assert.ok(subnet.utilization, "subnet utilization is missing");
  assert.ok(
    subnet.utilization.assigned > 0,
    `expected assigned leases > 0, got ${JSON.stringify(subnet.utilization)}`,
  );

  const leaseList = await callTool("kea_leases_list", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    limit: 5,
  });
  assert.ok(leaseList.json.leases.length > 0, "no leases found");
  const lease = leaseList.json.leases[0];
  assert.equal(typeof lease.ip, "string");
  assert.notEqual(lease.expiresAt, null, "lease expiresAt must be set");
  const leaseFind = await callTool("kea_lease_find", {
    server: serverName,
    service: "dhcp4",
    ip: lease.ip,
  });
  assert.equal(leaseFind.json.count, 1);
  assert.equal(leaseFind.json.leases[0].ip, lease.ip);

  const free = await callTool("kea_find_free_ip", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    limit: 3,
  });
  assert.ok(free.json.free.length > 0, "no free addresses found");
  const reservationIp = free.json.free[0];

  const reservationArgs = {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    ip: reservationIp,
    mac: options.mac,
    hostname: `mcp-e2e-${serverName}`,
  };
  const addPlan = await callTool("kea_reservation_add", reservationArgs);
  assert.equal(addPlan.json.dryRun, true);
  assert.deepEqual(addPlan.json.conflicts, []);
  const addApplied = await callTool("kea_reservation_add", {
    ...reservationArgs,
    dryRun: false,
    confirmToken: addPlan.json.confirmToken,
  });
  assert.equal(addApplied.json.applied, true);
  const reservationGet = await callTool("kea_reservation_get", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    ip: reservationIp,
  });
  assert.ok(reservationGet.json.count >= 1, "reservation was not created");

  const updatedHostname = `mcp-e2e-${serverName}-updated`;
  const updateArgs = {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    identify: { ip: reservationIp },
    changes: { hostname: updatedHostname },
  };
  const updatePlan = await callTool("kea_reservation_update", updateArgs);
  assert.deepEqual(updatePlan.json.conflicts, []);
  const updateApplied = await callTool("kea_reservation_update", {
    ...updateArgs,
    dryRun: false,
    confirmToken: updatePlan.json.confirmToken,
  });
  assert.equal(updateApplied.json.applied, true);
  const reservationUpdated = await callTool("kea_reservation_get", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    ip: reservationIp,
  });
  assert.equal(reservationUpdated.json.count, 1);
  assert.equal(reservationUpdated.json.reservations[0].hostname, updatedHostname);

  const deleteIdentify = { ip: reservationIp };
  const deletePlan = await callTool("kea_reservation_delete", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    identify: deleteIdentify,
  });
  assert.deepEqual(deletePlan.json.conflicts, []);
  const deleteApplied = await callTool("kea_reservation_delete", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    identify: deleteIdentify,
    dryRun: false,
    confirmToken: deletePlan.json.confirmToken,
  });
  assert.equal(deleteApplied.json.applied, true);
  const reservationAfter = await callTool("kea_reservation_get", {
    server: serverName,
    service: "dhcp4",
    subnetId: 1,
    ip: reservationIp,
  });
  assert.equal(reservationAfter.json.count, 0);

  const invalidPlan = await callTool(
    "kea_config_plan",
    {
      server: serverName,
      service: "dhcp4",
      patch: [{ op: "add", path: "/Dhcp4/definitely-invalid-parameter", value: true }],
    },
    { expectError: true },
  );
  assert.match(invalidPlan.text, /config-test rejected the change/);

  const assertApplied = (result, label) => {
    assert.equal(result.json.applied, true, `${label}: not applied`);
    assert.ok(result.json.backupId, `${label}: no backup id`);
    assert.equal(
      result.json.verify.hashMatches,
      true,
      `${label}: verify.hashMatches is not true (${JSON.stringify(result.json.verify)})`,
    );
    assert.equal(result.json.verify.statusOk, true, `${label}: status-get failed after apply`);
  };
  const rollbackTo = async (backupId, label) => {
    const rolledBack = await callTool("kea_config_rollback", {
      server: serverName,
      service: "dhcp4",
      backupId,
      persist: true,
    });
    assert.equal(rolledBack.json.applied, true, `${label}: rollback not applied`);
    assert.equal(rolledBack.json.verify.hashMatches, true, `${label}: rollback verify failed`);
  };
  const configValue = async (path) =>
    (await callTool("kea_config_get", { server: serverName, service: "dhcp4", path })).json;

  // Global lifetime change.
  const validPlan = await callTool("kea_config_plan", {
    server: serverName,
    service: "dhcp4",
    ops: [{ type: "set_lifetime", lifetime: 2400 }],
  });
  assert.ok(validPlan.json.planId);
  assert.equal(validPlan.json.configTest.ok, true);
  assert.ok(validPlan.json.diff.length > 0);

  const applied = await callTool("kea_config_apply", {
    server: serverName,
    service: "dhcp4",
    planId: validPlan.json.planId,
    persist: true,
  });
  assertApplied(applied, "global set_lifetime");
  assert.equal(await configValue("Dhcp4.valid-lifetime"), 2400);
  assert.equal(await configValue("Dhcp4.subnet4.0.valid-lifetime"), 2400, "subnet 1 must follow the global lifetime");
  await rollbackTo(applied.json.backupId, "global set_lifetime");
  assert.equal(await configValue("Dhcp4.valid-lifetime"), 1800);

  // Lifetime of subnet 1 only.
  const subnetPlan = await callTool("kea_config_plan", {
    server: serverName,
    service: "dhcp4",
    ops: [{ type: "set_lifetime", subnetId: 1, lifetime: 2400 }],
  });
  const subnetApplied = await callTool("kea_config_apply", {
    server: serverName,
    service: "dhcp4",
    planId: subnetPlan.json.planId,
    persist: true,
  });
  assertApplied(subnetApplied, "subnet set_lifetime");
  assert.equal(await configValue("Dhcp4.valid-lifetime"), 1800, "global lifetime must stay");
  assert.equal(await configValue("Dhcp4.subnet4.0.valid-lifetime"), 2400);
  await rollbackTo(subnetApplied.json.backupId, "subnet set_lifetime");
  assert.equal(await configValue("Dhcp4.subnet4.0.valid-lifetime"), 1800);

  // New subnet, then rollback.
  const subnetsBefore = await callTool("kea_subnets", { server: serverName, service: "dhcp4" });
  const addPlan2 = await callTool("kea_config_plan", {
    server: serverName,
    service: "dhcp4",
    ops: [
      {
        type: "add_subnet",
        id: 2,
        subnet: "203.0.113.0/24",
        pools: ["203.0.113.10 - 203.0.113.20"],
        options: { routers: "203.0.113.1" },
      },
    ],
  });
  const addApplied2 = await callTool("kea_config_apply", {
    server: serverName,
    service: "dhcp4",
    planId: addPlan2.json.planId,
    persist: true,
  });
  assertApplied(addApplied2, "add_subnet");
  const subnetsWith = await callTool("kea_subnets", { server: serverName, service: "dhcp4" });
  assert.equal(subnetsWith.json.subnets.length, subnetsBefore.json.subnets.length + 1);
  assert.ok(subnetsWith.json.subnets.some((entry) => entry.id === 2), "subnet 2 was not added");
  await rollbackTo(addApplied2.json.backupId, "add_subnet");
  const subnetsAfter = await callTool("kea_subnets", { server: serverName, service: "dhcp4" });
  assert.equal(subnetsAfter.json.subnets.length, subnetsBefore.json.subnets.length);

  const backups = await callTool("kea_config_backups", { server: serverName });
  assert.ok(backups.json.backups.length >= 6);
}

try {
  const tested = [];
  if (RUN_KEA3) tested.push(`${KEA3_URL} (kea3)`);
  if (RUN_KEA2) tested.push(`${KEA2_URL} (kea2)`);
  emit(`kea-mcp end-to-end test against ${tested.join(" and ")}`);
  await client.connect(transport);

  if (RUN_KEA3) {
    await checkServer("kea3", { description: "Kea 3.x direct HTTP control socket", mac: "02:00:00:00:aa:01" });
  }
  if (RUN_KEA2) {
    await checkServer("kea2", { description: "Kea 2.x Control Agent", mac: "02:00:00:00:aa:02" });
  }

  const auditLines = readFileSync(auditPath, "utf8").trim().split("\n").filter(Boolean);
  emit(`\naudit log entries: ${auditLines.length}`);
  emit(`\nAll end-to-end checks passed for ${[RUN_KEA3 ? "kea3" : "", RUN_KEA2 ? "kea2" : ""].filter(Boolean).join(" and ")}.`);
} catch (error) {
  emit(`\nFAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
} finally {
  try {
    await client.close();
  } catch {
    // ignore close errors
  }
  if (transcriptPath !== undefined) {
    const redacted = transcriptLines
      .join("\n")
      .split(KEA_PASSWORD)
      .join("[REDACTED]");
    const target = resolve(transcriptPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${redacted}\n`);
  }
  rmSync(tempDir, { recursive: true, force: true });
}

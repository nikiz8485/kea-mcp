import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AppConfig } from "../src/config.js";
import { createServer, createToolContext, packageVersion } from "../src/server.js";
import { FakeKea } from "./fake-kea.js";

function textOf(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
  const first = content?.[0];
  assert.ok(first && first.type === "text" && typeof first.text === "string");
  return first.text;
}

test("MCP client lists tools, calls status/config and writes audit log", async () => {
  const fake = new FakeKea();
  await fake.start();
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-mcp-"));
  const auditPath = join(dir, "audit.jsonl");

  const config: AppConfig = {
    servers: { main: { dhcp4: fake.url as string } },
    allowWrites: false,
    auditLog: auditPath,
  };
  const ctx = createToolContext(config, { env: {}, timeoutMs: 1000 });
  const server = createServer(ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });

  try {
    await server.connect(serverTransport);
    await client.connect(clientTransport);

    assert.equal(client.getServerVersion()?.version, packageVersion());

    const listed = await client.listTools();
    const names = listed.tools.map((tool) => tool.name).sort();
    assert.deepEqual(names, [
      "kea_config_backups",
      "kea_config_get",
      "kea_config_plan",
      "kea_diagnose_client",
      "kea_find_free_ip",
      "kea_lease_find",
      "kea_leases_list",
      "kea_reservation_get",
      "kea_reservations_list",
      "kea_servers",
      "kea_status",
      "kea_subnets",
    ]);

    const status = await client.callTool({
      name: "kea_status",
      arguments: { service: "dhcp4" },
    });
    assert.notEqual(status.isError, true);
    const statusJson = JSON.parse(textOf(status)) as Record<string, any>;
    assert.equal(statusJson.server, "main");
    assert.equal(statusJson.service, "dhcp4");
    assert.equal(statusJson.result, 0);
    assert.equal(statusJson.arguments.uptime, 1234);

    const configFull = await client.callTool({ name: "kea_config_get", arguments: {} });
    const configText = textOf(configFull);
    assert.ok(configText.includes("[REDACTED]"));
    assert.ok(!configText.includes("top-secret"));
    assert.ok(!configText.includes("abc123"));

    const configPart = await client.callTool({
      name: "kea_config_get",
      arguments: { path: "Dhcp4.subnet4" },
    });
    const partJson = JSON.parse(textOf(configPart)) as Array<Record<string, unknown>>;
    assert.equal(partJson[0]?.subnet, "192.0.2.0/24");

    const servers = await client.callTool({ name: "kea_servers", arguments: {} });
    const serversJson = JSON.parse(textOf(servers)) as {
      servers: Array<Record<string, any>>;
    };
    assert.equal(serversJson.servers[0]?.name, "main");
    assert.equal(serversJson.servers[0]?.reachable, true);
    assert.equal(serversJson.servers[0]?.version, "3.0.5");
    assert.equal(serversJson.servers[0]?.services.dhcp4.hooks.lease_cmds, true);

    const badPath = await client.callTool({
      name: "kea_config_get",
      arguments: { path: "Dhcp4.do-not-exist" },
    });
    assert.equal(badPath.isError, true);
    assert.match(textOf(badPath), /was not found/);

    const missingService = await client.callTool({
      name: "kea_status",
      arguments: { service: "dhcp6" },
    });
    assert.equal(missingService.isError, true);
    assert.match(textOf(missingService), /no endpoint configured for service dhcp6/);

    const lines = readFileSync(auditPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(lines.length >= 6);
    assert.equal(lines[0].tool, "kea_status");
    assert.equal(lines[0].ok, true);
    assert.ok(lines.some((entry) => entry.tool === "kea_config_get" && entry.ok === false));
  } finally {
    await client.close();
    await server.close();
    await fake.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigError, loadConfig, resolveAuth, resolveServerName } from "../src/config.js";

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-config-"));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("short form env config", () => {
  const config = loadConfig({
    KEA_URL: "http://10.0.0.2:8000",
    KEA_DHCP4_URL: "http://10.0.0.2:8004",
    KEA_USER: "kea",
    KEA_PASSWORD: "secret",
    KEA_ALLOW_WRITES: "1",
    KEA_AUDIT_LOG: "./audit.jsonl",
  });
  const main = config.servers.main;
  assert.ok(main);
  assert.equal(main.controlAgent, "http://10.0.0.2:8000");
  assert.equal(main.dhcp4, "http://10.0.0.2:8004");
  assert.equal(main.auth?.user, "kea");
  assert.equal(main.auth?.passwordEnv, "KEA_PASSWORD");
  assert.equal(main.auth?.password, undefined);
  assert.equal(config.allowWrites, true);
  assert.equal(config.auditLog, "./audit.jsonl");
});

test("short form defaults to read-only", () => {
  const config = loadConfig({ KEA_DHCP4_URL: "http://10.0.0.2:8004" });
  assert.equal(config.allowWrites, false);
});

test("missing endpoints give a clear error", () => {
  assert.throws(() => loadConfig({}), (error: unknown) => {
    assert.ok(error instanceof ConfigError);
    assert.match(error.message, /KEA_MCP_CONFIG/);
    assert.match(error.message, /KEA_URL/);
    return true;
  });
});

test("invalid endpoint and invalid allowWrites are rejected", () => {
  assert.throws(
    () => loadConfig({ KEA_DHCP4_URL: "ftp://host/kea" }),
    /KEA_DHCP4_URL is not a valid endpoint/,
  );
  assert.throws(
    () => loadConfig({ KEA_DHCP4_URL: "unix://relative/sock" }),
    /not a valid endpoint/,
  );
  assert.throws(
    () => loadConfig({ KEA_DHCP4_URL: "http://host:8004", KEA_ALLOW_WRITES: "yes" }),
    /KEA_ALLOW_WRITES must be 1 or 0/,
  );
});

test("JSON config file with servers, auth, tls and multi-server", () => {
  withTempDir((dir) => {
    const path = join(dir, "config.json");
    writeFileSync(
      path,
      JSON.stringify({
        servers: {
          main: {
            dhcp4: "http://10.0.0.2:8004",
            dhcp6: "http://10.0.0.2:8006",
            controlAgent: "http://10.0.0.2:8000",
            auth: { user: "kea", passwordEnv: "KEA_PASSWORD" },
            tls: { ca: "/etc/kea/ca.pem", insecure: false },
          },
          second: { dhcp4: "unix:///run/kea/kea4-ctrl-socket" },
        },
        allowWrites: false,
        auditLog: "./kea-mcp-audit.jsonl",
      }),
    );

    const config = loadConfig({ KEA_MCP_CONFIG: path });
    assert.deepEqual(Object.keys(config.servers), ["main", "second"]);
    assert.equal(config.servers.main?.dhcp6, "http://10.0.0.2:8006");
    assert.equal(config.servers.main?.tls?.ca, "/etc/kea/ca.pem");
    assert.equal(config.servers.main?.tls?.insecure, false);
    assert.equal(config.servers.second?.dhcp4, "unix:///run/kea/kea4-ctrl-socket");
    assert.equal(config.allowWrites, false);
    assert.equal(config.auditLog, "./kea-mcp-audit.jsonl");
    assert.equal(resolveServerName(config), "main");
    assert.equal(resolveServerName(config, "second"), "second");
  });
});

test("JSON config rejects unknown keys, invalid endpoints and bad JSON", () => {
  withTempDir((dir) => {
    const unknownKey = join(dir, "unknown.json");
    writeFileSync(
      unknownKey,
      JSON.stringify({ servers: { main: { dhcp4: "http://host:8004", bogus: 1 } } }),
    );
    assert.throws(() => loadConfig({ KEA_MCP_CONFIG: unknownKey }), /invalid config/);

    const noEndpoint = join(dir, "empty-server.json");
    writeFileSync(noEndpoint, JSON.stringify({ servers: { main: {} } }));
    assert.throws(() => loadConfig({ KEA_MCP_CONFIG: noEndpoint }), /at least one/);

    const badJson = join(dir, "bad.json");
    writeFileSync(badJson, "{not json");
    assert.throws(() => loadConfig({ KEA_MCP_CONFIG: badJson }), /not valid JSON/);

    const missing = join(dir, "missing.json");
    assert.throws(() => loadConfig({ KEA_MCP_CONFIG: missing }), /cannot read config file/);
  });
});

test("resolveAuth reads password from env and never requires inline passwords", () => {
  const auth = resolveAuth(
    { dhcp4: "http://host:8004", auth: { user: "kea", passwordEnv: "KEA_PASSWORD" } },
    "main",
    { KEA_PASSWORD: "s3cret" },
  );
  assert.deepEqual(auth, { user: "kea", password: "s3cret" });

  assert.throws(
    () =>
      resolveAuth(
        { dhcp4: "http://host:8004", auth: { user: "kea", passwordEnv: "KEA_PASSWORD" } },
        "main",
        {},
      ),
    /environment variable KEA_PASSWORD .* is not set/,
  );

  assert.equal(resolveAuth({ dhcp4: "http://host:8004" }, "main", {}), undefined);
});

test("resolveServerName rejects unknown servers", () => {
  assert.throws(
    () => resolveServerName({ servers: { main: { dhcp4: "http://host:8004" } }, allowWrites: false }, "other"),
    /unknown server "other"/,
  );
});

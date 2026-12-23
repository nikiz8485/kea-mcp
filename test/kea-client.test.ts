import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { ConfigError } from "../src/config.js";
import {
  createKeaClient,
  detectCapabilities,
  KeaCommandError,
  KeaConnectionError,
} from "../src/kea/client.js";
import { FakeKea } from "./fake-kea.js";

test("direct HTTP request has no service field and returns result", async () => {
  const fake = new FakeKea();
  await fake.start();
  try {
    const client = createKeaClient({ dhcp4: fake.url as string }, { env: {} });
    const response = await client.command("dhcp4", "status-get", { "lease-count": true });
    assert.equal(response.result, 0);
    assert.equal(response.arguments.machine, "kea-test");
    const sent = fake.requests[0]?.body;
    assert.equal(sent.command, "status-get");
    assert.equal(sent.service, undefined);
    assert.deepEqual(sent.arguments, { "lease-count": true });
  } finally {
    await fake.stop();
  }
});

test("Control Agent array response and service field", async () => {
  const fake = new FakeKea({ arrayResponse: true });
  await fake.start();
  try {
    const client = createKeaClient(
      { controlAgent: fake.url as string },
      { env: {}, serverName: "kea2" },
    );
    const response = await client.command("dhcp4", "status-get");
    assert.equal(response.result, 0);
    const sent = fake.requests[0]?.body;
    assert.deepEqual(sent.service, ["dhcp4"]);
    assert.equal(sent.command, "status-get");
  } finally {
    await fake.stop();
  }
});

test("direct endpoint wins over controlAgent when both are configured", async () => {
  const direct = new FakeKea();
  const ca = new FakeKea({ arrayResponse: true });
  await direct.start();
  await ca.start();
  try {
    const client = createKeaClient(
      { dhcp4: direct.url as string, controlAgent: ca.url as string },
      { env: {} },
    );
    await client.command("dhcp4", "status-get");
    assert.equal(direct.requests.length, 1);
    assert.equal(ca.requests.length, 0);
  } finally {
    await direct.stop();
    await ca.stop();
  }
});

test("result codes 1, 2 and 4 throw KeaCommandError; 3 is returned", async () => {
  for (const code of [1, 2, 4]) {
    const fake = new FakeKea({
      handler: () => ({ result: code, text: `failure-${code}` }),
    });
    await fake.start();
    try {
      const client = createKeaClient({ dhcp4: fake.url as string }, { env: {} });
      await assert.rejects(
        () => client.command("dhcp4", "status-get"),
        (error: unknown) => {
          assert.ok(error instanceof KeaCommandError);
          assert.equal(error.name, "KeaCommandError");
          assert.equal(error.result, code);
          assert.equal(error.command, "status-get");
          assert.equal(error.service, "dhcp4");
          assert.equal(error.text, `failure-${code}`);
          if (code === 2) {
            assert.match(
              error.message,
              /command not supported: is the hook library \(lease_cmds\/host_cmds\/stat_cmds\) loaded\?/,
            );
          }
          return true;
        },
      );
    } finally {
      await fake.stop();
    }
  }

  const empty = new FakeKea({ handler: () => ({ result: 3, text: "empty" }) });
  await empty.start();
  try {
    const client = createKeaClient({ dhcp4: empty.url as string }, { env: {} });
    const response = await client.command("dhcp4", "lease4-get-all");
    assert.equal(response.result, 3);
    assert.equal(response.text, "empty");
  } finally {
    await empty.stop();
  }
});

test("basic auth from passwordEnv and rejection on wrong credentials", async () => {
  const fake = new FakeKea({ auth: { user: "kea", password: "s3cret" } });
  await fake.start();
  try {
    const server = {
      dhcp4: fake.url as string,
      auth: { user: "kea", passwordEnv: "KEA_PASSWORD" },
    };
    const good = createKeaClient(server, { env: { KEA_PASSWORD: "s3cret" } });
    const response = await good.command("dhcp4", "status-get");
    assert.equal(response.result, 0);

    const bad = createKeaClient(server, { env: { KEA_PASSWORD: "wrong" } });
    await assert.rejects(
      () => bad.command("dhcp4", "status-get"),
      (error: unknown) => {
        assert.ok(error instanceof KeaConnectionError);
        assert.match(error.message, /rejected authentication \(HTTP 401\)/);
        assert.ok(!error.message.includes("wrong"));
        assert.ok(!error.message.includes("s3cret"));
        return true;
      },
    );

    const missing = createKeaClient(server, { env: {} });
    await assert.rejects(() => missing.command("dhcp4", "status-get"), (error: unknown) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /KEA_PASSWORD/);
      return true;
    });
  } finally {
    await fake.stop();
  }
});

test("timeout and connection errors are typed KeaConnectionError", async () => {
  const slow = new FakeKea({ delayMs: 500 });
  await slow.start();
  try {
    const client = createKeaClient({ dhcp4: slow.url as string }, { env: {}, timeoutMs: 100 });
    await assert.rejects(
      () => client.command("dhcp4", "status-get"),
      (error: unknown) => {
        assert.ok(error instanceof KeaConnectionError);
        assert.match(error.message, /timed out after 100 ms/);
        return true;
      },
    );
  } finally {
    await slow.stop();
  }

  const gone = new FakeKea();
  await gone.start();
  const url = gone.url as string;
  await gone.stop();
  const client = createKeaClient({ dhcp4: url }, { env: {}, timeoutMs: 1000 });
  await assert.rejects(
    () => client.command("dhcp4", "status-get"),
    (error: unknown) => {
      assert.ok(error instanceof KeaConnectionError);
      assert.match(error.message, /cannot reach Kea/);
      return true;
    },
  );
});

test("UNIX socket endpoint", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kea-mcp-unix-"));
  const socketPath = join(dir, "kea4-ctrl-socket");
  const fake = new FakeKea({ socketPath });
  await fake.start();
  try {
    const client = createKeaClient({ dhcp4: `unix://${socketPath}` }, { env: {} });
    const response = await client.command("dhcp4", "status-get");
    assert.equal(response.result, 0);
    assert.equal(response.arguments.uptime, 1234);
  } finally {
    await fake.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("detectCapabilities reports version, commands, hooks and caches", async () => {
  const fake = new FakeKea();
  await fake.start();
  try {
    const client = createKeaClient({ dhcp4: fake.url as string }, { env: {} });
    const first = await detectCapabilities(client, "dhcp4");
    assert.equal(first.version, "3.0.5");
    assert.ok(first.commands.includes("lease4-get"));
    assert.deepEqual(first.hooks, {
      lease_cmds: true,
      host_cmds: true,
      stat_cmds: true,
      ha: false,
    });
    const requestCount = fake.requests.length;
    const second = await detectCapabilities(client, "dhcp4");
    assert.deepEqual(second, first);
    assert.equal(fake.requests.length, requestCount);
  } finally {
    await fake.stop();
  }
});

test("detectCapabilities reports missing hooks when commands are absent", async () => {
  const fake = new FakeKea({
    handler: (req) => {
      if (req.body?.command === "version-get") {
        return { result: 0, arguments: { extended: "2.6.3 (tarball)\npremium: no" } };
      }
      if (req.body?.command === "list-commands") {
        return { result: 0, arguments: ["config-get", "leases-reclaim", "statistic-get-all", "status-get", "version-get"] };
      }
      return { result: 2, text: "unsupported" };
    },
  });
  await fake.start();
  try {
    const client = createKeaClient({ controlAgent: fake.url as string }, { env: {} });
    const caps = await detectCapabilities(client, "dhcp6");
    assert.equal(caps.version, "2.6.3");
    assert.deepEqual(caps.hooks, {
      lease_cmds: false,
      host_cmds: false,
      stat_cmds: false,
      ha: false,
    });
    assert.deepEqual(fake.requests[0]?.body.service, ["dhcp6"]);
  } finally {
    await fake.stop();
  }
});

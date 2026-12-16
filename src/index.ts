#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ConfigError, loadConfig } from "./config.js";
import { createServer, createToolContext, packageVersion } from "./server.js";
import { KeaCommandError, KeaConnectionError } from "./kea/client.js";

function usage(): string {
  return `kea-mcp ${packageVersion()} - MCP server for ISC Kea DHCP

Usage:
  kea-mcp [options]

Options:
  -h, --help     Show this help and exit
  -v, --version  Print the version and exit

Environment:
  KEA_MCP_CONFIG   Path to a JSON config file:
                   {"servers":{"main":{"dhcp4":"http://host:8004","dhcp6":"http://host:8006",
                   "controlAgent":"http://host:8000","auth":{"user":"kea","passwordEnv":"KEA_PASSWORD"},
                   "tls":{"ca":"/etc/kea/ca.pem","insecure":false}}},
                   "allowWrites":false,"auditLog":"./kea-mcp-audit.jsonl"}
  KEA_URL          Control Agent URL (short form config)
  KEA_DHCP4_URL    Kea 3.x DHCPv4 control socket URL (http, https or unix:///path)
  KEA_DHCP6_URL    Kea 3.x DHCPv6 control socket URL (http, https or unix:///path)
  KEA_USER         Basic auth user (short form config)
  KEA_PASSWORD     Basic auth password (short form config; read from the environment)
  KEA_ALLOW_WRITES Set to 1 to enable write tools (default: read-only)
  KEA_AUDIT_LOG    Path to an append-only JSONL audit log

The server speaks MCP over stdio and logs nothing to stdout except protocol messages.`;
}

function fail(message: string, code = 1): never {
  process.stderr.write(`kea-mcp: ${message}\n`);
  process.exit(code);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (args.includes("--version") || args.includes("-v")) {
    process.stdout.write(`${packageVersion()}\n`);
    return;
  }
  if (args.length > 0) {
    fail(`unknown argument: ${args[0]} (try --help)`, 2);
  }

  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) fail(error.message);
    throw error;
  }

  const ctx = createToolContext(config);
  const server = createServer(ctx);
  const transport = new StdioServerTransport();
  await server.connect(transport);

  const shutdown = () => {
    void server.close().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError || error instanceof KeaConnectionError || error instanceof KeaCommandError) {
    fail(error.message);
  }
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  fail(message);
});

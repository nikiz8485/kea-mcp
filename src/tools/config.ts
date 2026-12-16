import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveServerName } from "../config.js";
import { redactSecrets } from "../redact.js";
import { compactJson, defineTool, type ToolContext } from "./types.js";

const inputSchema = {
  server: z
    .string()
    .min(1)
    .optional()
    .describe("Configured server name. Defaults to the only server or \"main\"."),
  service: z
    .enum(["dhcp4", "dhcp6"])
    .optional()
    .describe("Kea daemon: dhcp4 (default) or dhcp6."),
  path: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Optional dotted path into the configuration, for example \"Dhcp4.subnet4\" or \"Dhcp6.interfaces-config\".",
    ),
};

function walkPath(root: unknown, segments: string[]): { found: boolean; value?: unknown } {
  let current: unknown = root;
  for (const segment of segments) {
    if (current === null || current === undefined) return { found: false };
    if (Array.isArray(current)) {
      if (/^\d+$/.test(segment)) {
        const index = Number(segment);
        if (index < 0 || index >= current.length) return { found: false };
        current = current[index];
        continue;
      }
      const match = current.find(
        (entry) =>
          entry !== null &&
          typeof entry === "object" &&
          ((entry as Record<string, unknown>).name === segment ||
            (entry as Record<string, unknown>).id === segment),
      );
      if (match === undefined) return { found: false };
      current = match;
      continue;
    }
    if (typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, segment)) return { found: false };
      current = record[segment];
      continue;
    }
    return { found: false };
  }
  return { found: true, value: current };
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_config_get",
    title: "Get Kea configuration",
    description:
      "Run config-get on a Kea daemon. Secret values (password, secret, key, token) are redacted, including in user-context. Use `path` to return one section only.",
    inputSchema,
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = args.service ?? "dhcp4";
      const client = ctx.client(serverName);
      const response = await client.command(service, "config-get");
      const redacted = redactSecrets(response);

      if (args.path === undefined) {
        return compactJson({ server: serverName, service, ...redacted });
      }

      const segments = args.path.split(".").filter((part) => part.length > 0);
      if (segments.length === 0) {
        return compactJson({ server: serverName, service, ...redacted });
      }
      const result = walkPath(redacted.arguments, segments);
      if (!result.found) {
        throw new Error(`path "${args.path}" was not found in the Kea configuration`);
      }
      return compactJson(result.value);
    },
  });
}

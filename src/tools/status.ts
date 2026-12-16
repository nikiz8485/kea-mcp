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
};

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_status",
    title: "Kea status",
    description:
      "Run status-get on a Kea daemon and return its status, uptime, lease counts and socket info.",
    inputSchema,
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = args.service ?? "dhcp4";
      const client = ctx.client(serverName);
      const response = await client.command(service, "status-get");
      return compactJson(redactSecrets({ server: serverName, service, ...response }));
    },
  });
}

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveServerName, type ServerConfig } from "../config.js";
import {
  detectCapabilities,
  type KeaCapabilities,
  type KeaService,
} from "../kea/client.js";
import { compactJson, defineTool, type ToolContext } from "./types.js";

const inputSchema = {
  server: z
    .string()
    .min(1)
    .optional()
    .describe("Configured server name. Omit to list all configured servers."),
  service: z
    .enum(["dhcp4", "dhcp6"])
    .optional()
    .describe("Unused for listing; kept for a uniform tool interface."),
};

interface ServiceProbe {
  reachable: boolean;
  version?: string | null;
  capabilities?: KeaCapabilities;
  error?: string;
}

function servicesToProbe(server: ServerConfig): KeaService[] {
  const services: KeaService[] = [];
  if (server.dhcp4) services.push("dhcp4");
  if (server.dhcp6) services.push("dhcp6");
  if (server.d2) services.push("d2");
  if (server.controlAgent && services.length === 0) services.push("ca");
  return services;
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_servers",
    title: "List Kea servers",
    description:
      "List configured Kea servers with reachability, Kea version and detected hook capabilities (lease_cmds, host_cmds, stat_cmds, ha).",
    inputSchema,
    handler: async (args) => {
      const names =
        args.server !== undefined
          ? [resolveServerName(ctx.config, args.server)]
          : Object.keys(ctx.config.servers);

      const results = [];
      for (const name of names) {
        const serverConfig = ctx.config.servers[name] as ServerConfig;
        const client = ctx.client(name);
        const services: Record<string, ServiceProbe> = {};
        let topVersion: string | null | undefined;
        let topCapabilities: KeaCapabilities | undefined;
        let anyReachable = false;

        for (const service of servicesToProbe(serverConfig)) {
          try {
            await client.command(service, "status-get");
            const capabilities = await detectCapabilities(client, service);
            services[service] = {
              reachable: true,
              version: capabilities.version,
              capabilities,
            };
            anyReachable = true;
            if (topVersion === undefined) topVersion = capabilities.version;
            if (topCapabilities === undefined) topCapabilities = capabilities;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            services[service] = { reachable: false, error: message };
          }
        }

        if (servicesToProbe(serverConfig).length === 0) {
          // controlAgent is configured together with a daemon; report it too.
          try {
            await client.command("ca", "status-get");
            const capabilities = await detectCapabilities(client, "ca");
            services.ca = {
              reachable: true,
              version: capabilities.version,
              capabilities,
            };
            anyReachable = true;
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            services.ca = { reachable: false, error: message };
          }
        }

        results.push({
          name,
          reachable: anyReachable,
          version: topVersion ?? null,
          capabilities: topCapabilities ?? null,
          services,
        });
      }

      return compactJson({ servers: results });
    },
  });
}

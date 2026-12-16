import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import type { AuditLogger } from "../audit.js";
import type { AppConfig } from "../config.js";
import type { KeaClient } from "../kea/client.js";
import { redactSecrets } from "../redact.js";
import type { AppState } from "../state.js";

export interface ToolContext {
  client(serverName?: string): KeaClient;
  config: AppConfig;
  audit: AuditLogger;
  allowWrites: boolean;
  env: NodeJS.ProcessEnv;
  tokenSecret: Buffer;
  state: AppState;
}

export interface ToolDefinition<S extends z.ZodRawShape> {
  name: string;
  title?: string;
  description: string;
  inputSchema: S;
  /** Write tools are registered only when allowWrites is true. */
  write?: boolean;
  handler: (args: z.infer<z.ZodObject<S>>) => Promise<string> | string;
}

export function defineTool<S extends z.ZodRawShape>(
  server: McpServer,
  ctx: ToolContext,
  def: ToolDefinition<S>,
): void {
  if (def.write === true && !ctx.allowWrites) return;

  const config = {
    ...(def.title !== undefined ? { title: def.title } : {}),
    description: def.description,
    inputSchema: def.inputSchema,
    annotations:
      def.write === true
        ? { readOnlyHint: false, destructiveHint: true }
        : { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
  };

  const callback = async (rawArgs: unknown) => {
    const args = rawArgs as z.infer<z.ZodObject<S>>;
    const input = args as Record<string, unknown>;
    try {
      const text = await def.handler(args);
      ctx.audit.log({
        tool: def.name,
        ...(typeof input.server === "string" ? { server: input.server } : {}),
        ...(typeof input.service === "string" ? { service: input.service } : {}),
        args: redactSecrets(input),
        ok: true,
      });
      return { content: [{ type: "text" as const, text }] };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      ctx.audit.log({
        tool: def.name,
        ...(typeof input.server === "string" ? { server: input.server } : {}),
        ...(typeof input.service === "string" ? { service: input.service } : {}),
        args: redactSecrets(input),
        ok: false,
        error: message,
      });
      return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
    }
  };

  // The SDK callback type is generic over the input schema shape; the shape
  // is validated by the SDK before this handler runs.
  server.registerTool(def.name, config as never, callback as never);
}

export function compactJson(value: unknown): string {
  return JSON.stringify(value);
}

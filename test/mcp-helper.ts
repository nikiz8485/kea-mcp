import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AppConfig } from "../src/config.js";
import { createServer, createToolContext, type ToolContext } from "../src/server.js";

export interface ToolCallResult {
  text: string;
  isError: boolean;
  json: any;
}

export interface TestHarness {
  client: Client;
  ctx: ToolContext;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolCallResult>;
  close(): Promise<void>;
}

export async function createHarness(
  config: AppConfig,
  options: { allowWrites?: boolean } = {},
): Promise<TestHarness> {
  const effective: AppConfig = {
    ...config,
    allowWrites: options.allowWrites ?? config.allowWrites,
  };
  const ctx = createToolContext(effective, { env: {}, timeoutMs: 3000 });
  const server = createServer(ctx);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "0.0.1" });
  await server.connect(serverTransport);
  await client.connect(clientTransport);

  const callTool = async (name: string, args: Record<string, unknown>): Promise<ToolCallResult> => {
    const result = await client.callTool({ name, arguments: args });
    const content = (result as { content?: Array<{ type: string; text?: string }> }).content;
    const first = content?.[0];
    assert.ok(first && first.type === "text" && typeof first.text === "string", `tool ${name} must return text`);
    const text = first.text;
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      json = undefined;
    }
    return { text, isError: (result as { isError?: boolean }).isError === true, json };
  };

  return {
    client,
    ctx,
    callTool,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

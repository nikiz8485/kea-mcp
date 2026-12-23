import http from "node:http";
import type { AddressInfo } from "node:net";
import { rmSync } from "node:fs";

export interface RecordedRequest {
  headers: http.IncomingHttpHeaders;
  body: any;
}

export interface FakeKeaOptions {
  handler?: (req: RecordedRequest) => unknown | Promise<unknown>;
  auth?: { user: string; password: string };
  arrayResponse?: boolean;
  delayMs?: number;
  socketPath?: string;
  port?: number;
}

export function defaultKeaHandler(req: RecordedRequest): unknown {
  const command = req.body?.command;
  switch (command) {
    case "version-get":
      return { result: 0, arguments: { extended: "3.0.5" } };
    case "list-commands":
      return {
        result: 0,
        arguments: [
          "config-get",
          "status-get",
          "stat-lease4-get",
          "version-get",
          "list-commands",
          "lease4-get",
          "reservation-get",
          "statistic-get-all",
        ],
      };
    case "status-get":
      return {
        result: 0,
        arguments: { machine: "kea-test", uptime: 1234, pid: 42 },
      };
    case "config-get":
      return {
        result: 0,
        arguments: {
          Dhcp4: {
            "control-socket": { "socket-type": "http", "socket-name": "/tmp/kea4.sock" },
            "user-context": { password: "top-secret", "api-key": "abc123" },
            subnet4: [{ id: 1, subnet: "192.0.2.0/24" }],
          },
        },
      };
    default:
      return { result: 2, text: "command not supported" };
  }
}

export class FakeKea {
  readonly server: http.Server;
  readonly requests: RecordedRequest[] = [];
  url: string | undefined;

  constructor(private readonly options: FakeKeaOptions = {}) {
    this.server = http.createServer((req, res) => {
      void this.handle(req, res);
    });
  }

  private async handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const raw = Buffer.concat(chunks).toString("utf8");
    let body: any;
    try {
      body = raw.length > 0 ? JSON.parse(raw) : undefined;
    } catch {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ result: 1, text: "invalid JSON" }));
      return;
    }

    const recorded: RecordedRequest = { headers: req.headers, body };
    this.requests.push(recorded);

    if (this.options.auth) {
      const expected = `Basic ${Buffer.from(
        `${this.options.auth.user}:${this.options.auth.password}`,
      ).toString("base64")}`;
      if (req.headers.authorization !== expected) {
        res.writeHead(401, { "content-type": "text/plain" });
        res.end("Unauthorized");
        return;
      }
    }

    if (this.options.delayMs !== undefined && this.options.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, this.options.delayMs));
    }

    const handler = this.options.handler ?? defaultKeaHandler;
    const result = await handler(recorded);
    const payload =
      this.options.arrayResponse === true && !Array.isArray(result) ? [result] : result;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      if (this.options.socketPath !== undefined) {
        try {
          rmSync(this.options.socketPath, { force: true });
        } catch {
          // ignore
        }
        this.server.listen(this.options.socketPath, () => resolve());
      } else {
        this.server.listen(this.options.port ?? 0, "127.0.0.1", () => resolve());
      }
    });
    if (this.options.socketPath === undefined) {
      const address = this.server.address() as AddressInfo;
      this.url = `http://127.0.0.1:${address.port}`;
    }
  }

  async stop(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
      this.server.closeAllConnections?.();
    });
    if (this.options.socketPath !== undefined) {
      rmSync(this.options.socketPath, { force: true });
    }
  }
}

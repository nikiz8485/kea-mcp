import { poolAddressCount, parsePoolRange } from "../src/kea/net.js";
import { FakeKea, type RecordedRequest } from "./fake-kea.js";

export interface MockHooks {
  lease_cmds?: boolean;
  host_cmds?: boolean;
  stat_cmds?: boolean;
  ha?: boolean;
}

export interface MockKeaOptions {
  version?: string;
  hooks?: MockHooks;
  leases?: Record<string, unknown>[];
  hostReservations?: Record<string, unknown>[];
  failVerificationOnce?: boolean;
  maxPageSize?: number;
  statRows?: { columns: string[]; rows: unknown[][] } | null;
  statisticSamples?: Record<string, unknown> | null;
  port?: number;
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function subnetsOf(configDoc: Record<string, unknown>, key: "subnet4" | "subnet6") {
  const daemonKey = key === "subnet4" ? "Dhcp4" : "Dhcp6";
  const daemon = configDoc[daemonKey];
  if (daemon === null || typeof daemon !== "object") return [] as Record<string, unknown>[];
  return asRecordArray((daemon as Record<string, unknown>)[key]);
}

function validateConfigTest(doc: unknown): string | null {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    return "configuration must be a JSON object";
  }
  const record = doc as Record<string, unknown>;
  if (record["definitely-invalid-parameter"] !== undefined) {
    return "invalid parameter definitely-invalid-parameter";
  }
  if (record.Dhcp4 === undefined && record.Dhcp6 === undefined) {
    return "missing Dhcp4 or Dhcp6 section";
  }
  for (const key of ["Dhcp4", "Dhcp6"] as const) {
    const daemon = record[key];
    if (daemon === undefined) continue;
    if (daemon === null || typeof daemon !== "object" || Array.isArray(daemon)) {
      return `${key} must be an object`;
    }
    const daemonRecord = daemon as Record<string, unknown>;
    if (daemonRecord["definitely-invalid-parameter"] !== undefined) {
      return `${key}: unknown parameter definitely-invalid-parameter`;
    }
    if (daemonRecord["unknown-parameter"] !== undefined) {
      return `${key}: unknown parameter unknown-parameter`;
    }
    const subnets = asRecordArray(daemonRecord[key === "Dhcp4" ? "subnet4" : "subnet6"]);
    for (const subnet of subnets) {
      for (const poolEntry of asRecordArray(subnet.pools)) {
        if (typeof poolEntry.pool === "string" && parsePoolRange(poolEntry.pool) === null) {
          return `invalid pool "${poolEntry.pool}"`;
        }
      }
    }
  }
  return null;
}

export class MockKea {
  readonly fake: FakeKea;
  configDoc: Record<string, unknown>;
  leases: Record<string, unknown>[];
  hostReservations: Record<string, unknown>[];
  readonly options: MockKeaOptions;
  readonly commands: Array<{ command: string; arguments?: unknown; service?: unknown }> = [];
  configSetCount = 0;
  configWriteCalls: unknown[] = [];
  private failNextStatus = false;

  constructor(configDoc: Record<string, unknown>, options: MockKeaOptions = {}) {
    this.configDoc = clone(configDoc);
    this.options = options;
    this.leases = clone(options.leases ?? []);
    if (options.hostReservations !== undefined) {
      this.hostReservations = clone(options.hostReservations);
    } else {
      this.hostReservations = [];
      for (const subnet of subnetsOf(this.configDoc, "subnet4")) {
        for (const reservation of asRecordArray(subnet.reservations)) {
          this.hostReservations.push({ "subnet-id": subnet.id, ...clone(reservation) });
        }
      }
    }
    this.fake = new FakeKea({
      handler: (req) => this.handle(req),
      ...(options.port !== undefined ? { port: options.port } : {}),
    });
  }

  static baseConfig(): Record<string, unknown> {
    return {
      Dhcp4: {
        "interfaces-config": { interfaces: ["eth0"] },
        "valid-lifetime": 1800,
        subnet4: [
          {
            id: 1,
            subnet: "192.0.2.0/24",
            pools: [{ pool: "192.0.2.100 - 192.0.2.120" }],
            "option-data": [
              { name: "routers", data: "192.0.2.1" },
              { name: "domain-name-servers", data: "192.0.2.53" },
            ],
            reservations: [
              {
                "hw-address": "02:00:00:00:00:aa",
                "ip-address": "192.0.2.50",
                hostname: "reserved-host",
              },
            ],
          },
        ],
      },
    };
  }

  static sampleLeases(): Record<string, unknown>[] {
    return [
      {
        "ip-address": "192.0.2.101",
        "hw-address": "02:00:00:00:00:01",
        "client-id": "01:02:00:00:00:00:00:01",
        hostname: "client-1",
        "valid-lifetime": 1800,
        cltt: 1700000000,
        state: 0,
        "subnet-id": 1,
      },
      {
        "ip-address": "192.0.2.102",
        "hw-address": "02:00:00:00:00:02",
        hostname: "client-2",
        "valid-lifetime": 1800,
        cltt: 1700000100,
        state: 0,
        "subnet-id": 1,
      },
      {
        "ip-address": "192.0.2.103",
        "hw-address": "02:00:00:00:00:03",
        hostname: "client-3",
        "valid-lifetime": 1800,
        cltt: 1700000200,
        state: 1,
        "subnet-id": 1,
      },
    ];
  }

  private hooks(): Required<MockHooks> {
    return {
      lease_cmds: this.options.hooks?.lease_cmds ?? true,
      host_cmds: this.options.hooks?.host_cmds ?? false,
      stat_cmds: this.options.hooks?.stat_cmds ?? true,
      ha: this.options.hooks?.ha ?? false,
    };
  }

  private listCommands(): string[] {
    const hooks = this.hooks();
    const commands = [
      "config-get",
      "config-set",
      "config-test",
      "config-write",
      "status-get",
      "version-get",
      "list-commands",
    ];
    if (hooks.lease_cmds) {
      commands.push(
        "lease4-get",
        "lease4-get-all",
        "lease4-get-page",
        "lease4-get-by-hw-address",
        "lease4-get-by-hostname",
        "lease4-get-by-client-id",
        "lease6-get",
        "lease6-get-page",
        "lease6-get-by-duid",
        "lease6-get-by-hostname",
      );
    }
    if (hooks.host_cmds) {
      commands.push(
        "reservation-get",
        "reservation-get-page",
        "reservation-add",
        "reservation-update",
        "reservation-del",
      );
    }
    if (hooks.stat_cmds) {
      commands.push("stat-lease4-get", "statistic-get-all");
    }
    if (hooks.ha) commands.push("ha-heartbeat");
    return commands;
  }

  async start(): Promise<string> {
    await this.fake.start();
    return this.fake.url as string;
  }

  async stop(): Promise<void> {
    await this.fake.stop();
  }

  private findLease(args: Record<string, unknown>): Record<string, unknown> | undefined {
    return this.leases.find((lease) => lease["ip-address"] === args["ip-address"]);
  }

  private findLeasesBy(field: string, value: unknown): Record<string, unknown>[] {
    const target = String(value).toLowerCase();
    return this.leases.filter(
      (lease) => typeof lease[field] === "string" && lease[field].toLowerCase() === target,
    );
  }

  private pageLeases(args: Record<string, unknown>): Record<string, unknown> {
    const limit = Math.max(
      1,
      Math.min(
        Number(args.limit ?? 100),
        this.options.maxPageSize ?? 1000,
      ),
    );
    const sorted = [...this.leases].sort((a, b) =>
      String(a["ip-address"]).localeCompare(String(b["ip-address"]), undefined, { numeric: true }),
    );
    let start = 0;
    if (typeof args.from === "string" && args.from !== "start") {
      const index = sorted.findIndex((lease) => lease["ip-address"] === args.from);
      start = index >= 0 ? index + 1 : sorted.length;
    }
    const page = sorted.slice(start, start + limit);
    if (page.length === 0) return { result: 3, text: "no leases" };
    return { result: 0, arguments: { leases: page } };
  }

  private reservationMatch(entry: Record<string, unknown>, args: Record<string, unknown>): boolean {
    if (args["subnet-id"] !== undefined && Number(entry["subnet-id"]) !== Number(args["subnet-id"])) {
      return false;
    }
    for (const key of ["ip-address", "hw-address", "hostname", "duid"]) {
      if (args[key] === undefined) continue;
      if (key === "hw-address") {
        if (
          typeof entry[key] !== "string" ||
          entry[key].toLowerCase() !== String(args[key]).toLowerCase()
        ) {
          return false;
        }
      } else if (entry[key] !== args[key]) {
        return false;
      }
    }
    return true;
  }

  private async handle(req: RecordedRequest): Promise<unknown> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const command = typeof body.command === "string" ? body.command : "";
    const args = (body.arguments ?? {}) as Record<string, unknown>;
    this.commands.push({ command, arguments: body.arguments, service: body.service });
    const hooks = this.hooks();
    if (command.startsWith("lease") && !hooks.lease_cmds) {
      return { result: 2, text: `command not supported: ${command}` };
    }

    switch (command) {
      case "version-get":
        return { result: 0, arguments: { extended: this.options.version ?? "3.0.5" } };
      case "list-commands":
        return { result: 0, arguments: this.listCommands() };
      case "status-get":
        if (this.failNextStatus) {
          this.failNextStatus = false;
          return { result: 1, text: "simulated status failure" };
        }
        return { result: 0, arguments: { machine: "kea-mock", uptime: 100 } };
      case "config-get":
        return { result: 0, arguments: this.configDoc };
      case "config-test": {
        const error = validateConfigTest(body.arguments);
        if (error !== null) return { result: 1, text: error };
        return { result: 0, text: "Configuration seems sane." };
      }
      case "config-set": {
        this.configSetCount += 1;
        if (this.options.failVerificationOnce === true && this.configSetCount === 1) {
          this.failNextStatus = true;
        }
        this.configDoc = clone(body.arguments);
        return { result: 0, text: "Configuration successful." };
      }
      case "config-write":
        this.configWriteCalls.push(body.arguments ?? {});
        return { result: 0, text: "Configuration written." };
      case "lease4-get":
      case "lease6-get": {
        const lease = this.findLease(args);
        if (lease === undefined) return { result: 3, text: "lease not found" };
        return { result: 0, arguments: lease };
      }
      case "lease4-get-by-hw-address":
      case "lease6-get-by-hw-address":
        return this.leaseList(this.findLeasesBy("hw-address", args["hw-address"]));
      case "lease4-get-by-hostname":
      case "lease6-get-by-hostname":
        return this.leaseList(this.findLeasesBy("hostname", args.hostname));
      case "lease4-get-by-client-id":
        return this.leaseList(this.findLeasesBy("client-id", args["client-id"]));
      case "lease6-get-by-duid":
        return this.leaseList(this.findLeasesBy("duid", args.duid));
      case "lease4-get-page":
      case "lease6-get-page":
        return this.pageLeases(args);
      case "lease4-get-all":
      case "lease6-get-all": {
        let leases = this.leases;
        if (Array.isArray(args.subnets)) {
          const ids = args.subnets.map(Number);
          leases = leases.filter((lease) => ids.includes(Number(lease["subnet-id"])));
        }
        if (leases.length === 0) return { result: 3, text: "no leases" };
        return { result: 0, arguments: { leases } };
      }
      case "stat-lease4-get": {
        if (!hooks.stat_cmds) return { result: 2, text: "command not supported" };
        if (this.options.statRows === null) return { result: 2, text: "command not supported" };
        if (this.options.statRows !== undefined) {
          return { result: 0, arguments: { "result-set": this.options.statRows } };
        }
        const rows = subnetsOf(this.configDoc, "subnet4").map((subnet) => {
          const id = Number(subnet.id);
          const pools = asRecordArray(subnet.pools)
            .map((entry) => entry.pool)
            .filter((pool): pool is string => typeof pool === "string");
          const total = poolAddressCount(pools);
          const assigned = this.leases.filter(
            (lease) => Number(lease["subnet-id"]) === id && (lease.state ?? 0) === 0,
          ).length;
          const declined = this.leases.filter(
            (lease) => Number(lease["subnet-id"]) === id && lease.state === 1,
          ).length;
          return [id, total, assigned, declined];
        });
        return {
          result: 0,
          arguments: {
            "result-set": {
              columns: [
                "subnet-id",
                "total-addresses",
                "assigned-addresses",
                "declined-addresses",
              ],
              rows,
            },
          },
        };
      }
      case "statistic-get-all": {
        if (this.options.statisticSamples === undefined) {
          return { result: 2, text: "command not supported" };
        }
        if (this.options.statisticSamples === null) {
          return { result: 2, text: "command not supported" };
        }
        return { result: 0, arguments: this.options.statisticSamples };
      }
      case "reservation-get-page": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const subnetId = Number(args["subnet-id"]);
        const limit = Number(args.limit ?? 100);
        const list = this.hostReservations
          .filter((entry) => Number(entry["subnet-id"]) === subnetId)
          .slice(0, limit);
        return { result: 0, arguments: { reservations: list } };
      }
      case "reservation-get": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const match = this.hostReservations.find((entry) => {
          if (
            args["subnet-id"] !== undefined &&
            Number(entry["subnet-id"]) !== Number(args["subnet-id"])
          ) {
            return false;
          }
          for (const key of ["ip-address", "hw-address", "hostname", "duid"]) {
            if (args[key] !== undefined && entry[key] !== args[key]) return false;
          }
          return true;
        });
        if (match === undefined) return { result: 3, text: "not found" };
        return { result: 0, arguments: match };
      }
      case "reservation-add": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const reservation = (args.reservation ?? {}) as Record<string, unknown>;
        const duplicate = this.hostReservations.some(
          (entry) =>
            Number(entry["subnet-id"]) === Number(reservation["subnet-id"]) &&
            (entry["ip-address"] === reservation["ip-address"] ||
              (reservation["hw-address"] !== undefined &&
                entry["hw-address"] === reservation["hw-address"])),
        );
        if (duplicate) return { result: 1, text: "reservation already exists" };
        this.hostReservations.push(clone(reservation));
        return { result: 0, text: "IPv4 reservation added" };
      }
      case "reservation-update": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const reservation = (args.reservation ?? {}) as Record<string, unknown>;
        const index = this.hostReservations.findIndex((entry) => {
          if (Number(entry["subnet-id"]) !== Number(reservation["subnet-id"])) return false;
          if (
            reservation["hw-address"] !== undefined &&
            entry["hw-address"] === reservation["hw-address"]
          ) {
            return true;
          }
          if (reservation.duid !== undefined && entry.duid === reservation.duid) return true;
          if (
            reservation.hostname !== undefined &&
            entry.hostname === reservation.hostname
          ) {
            return true;
          }
          return entry["ip-address"] === reservation["ip-address"];
        });
        if (index < 0) return { result: 3, text: "reservation not found" };
        this.hostReservations[index] = clone(reservation);
        return { result: 0, text: "IPv4 reservation updated" };
      }
      case "reservation-del": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const index = this.hostReservations.findIndex((entry) =>
          this.reservationMatch(entry, args),
        );
        if (index < 0) return { result: 3, text: "reservation not found" };
        this.hostReservations.splice(index, 1);
        return { result: 0, text: "IPv4 reservation deleted" };
      }
      default:
        return { result: 2, text: `command not supported: ${command}` };
    }
  }

  private leaseList(leases: Record<string, unknown>[]): unknown {
    if (leases.length === 0) return { result: 3, text: "lease not found" };
    return { result: 0, arguments: { leases } };
  }
}

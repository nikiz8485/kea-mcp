import { hashJson } from "../src/kea/json.js";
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
  /** Hosts stored in the hosts database (each with "subnet-id"). */
  hostReservations?: Record<string, unknown>[];
  failVerificationOnce?: boolean;
  /** The first config-set returns a hash that config-get does not report afterwards. */
  badSetHashOnce?: boolean;
  /** Behave like Kea older than 2.4: no hash in config-get and config-set. */
  noHash?: boolean;
  /** Answer one command with a fixed non-zero result (fault injection). */
  failCommand?: { command: string; result: number };
  /** Configure a hosts database (needed for host_cmds writes to succeed). */
  hostsDatabase?: boolean;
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

function daemonKeyOf(key: "subnet4" | "subnet6"): "Dhcp4" | "Dhcp6" {
  return key === "subnet4" ? "Dhcp4" : "Dhcp6";
}

/** All subnet objects (by reference), including those inside shared networks. */
function subnetsOf(configDoc: Record<string, unknown>, key: "subnet4" | "subnet6") {
  const daemon = configDoc[daemonKeyOf(key)];
  if (daemon === null || typeof daemon !== "object") return [] as Record<string, unknown>[];
  const record = daemon as Record<string, unknown>;
  const subnets = asRecordArray(record[key]);
  for (const network of asRecordArray(record["shared-networks"])) {
    subnets.push(...asRecordArray(network[key]));
  }
  return subnets;
}

function normalizePool(pool: string): string {
  const match = /^\s*(\S+)\s*-\s*(\S+)\s*$/.exec(pool);
  return match !== null ? `${match[1]}-${match[2]}` : pool.trim();
}

/** Mimics Kea filling in defaults and normalising values; idempotent. */
function normalizeConfig(doc: Record<string, unknown>): void {
  for (const key of ["subnet4", "subnet6"] as const) {
    const daemon = doc[daemonKeyOf(key)];
    if (daemon === null || typeof daemon !== "object") continue;
    const global = (daemon as Record<string, unknown>)["valid-lifetime"];
    for (const subnet of subnetsOf(doc, key)) {
      if (subnet["valid-lifetime"] === undefined && typeof global === "number") {
        subnet["valid-lifetime"] = global;
      }
      if (typeof subnet["valid-lifetime"] === "number") {
        if (subnet["min-valid-lifetime"] === undefined) {
          subnet["min-valid-lifetime"] = subnet["valid-lifetime"];
        }
        if (subnet["max-valid-lifetime"] === undefined) {
          subnet["max-valid-lifetime"] = subnet["valid-lifetime"];
        }
      }
      if (subnet["option-data"] === undefined) subnet["option-data"] = [];
      for (const poolEntry of asRecordArray(subnet.pools)) {
        if (typeof poolEntry.pool === "string") poolEntry.pool = normalizePool(poolEntry.pool);
        if (poolEntry["option-data"] === undefined) poolEntry["option-data"] = [];
      }
      if (subnet.reservations === undefined) subnet.reservations = [];
      for (const reservation of asRecordArray(subnet.reservations)) {
        if (reservation.hostname === undefined) reservation.hostname = "";
        if (reservation["option-data"] === undefined) reservation["option-data"] = [];
        if (reservation["client-classes"] === undefined) reservation["client-classes"] = [];
      }
    }
  }
}

function validateConfig(doc: unknown): string | null {
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    return "configuration must be a JSON object";
  }
  const record = doc as Record<string, unknown>;
  if (record.hash !== undefined) return "Unsupported 'hash' parameter.";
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
    for (const logger of asRecordArray(daemonRecord.loggers)) {
      if (logger.output !== undefined) {
        return "unsupported configuration parameter 'output' in logger; use output-options";
      }
    }
    const subnetKey = key === "Dhcp4" ? "subnet4" : "subnet6";
    for (const subnet of subnetsOf(record, subnetKey)) {
      if (subnet["dhcp-socket-type"] !== undefined) {
        return "unsupported configuration parameter 'dhcp-socket-type' in subnet";
      }
      for (const poolEntry of asRecordArray(subnet.pools)) {
        if (typeof poolEntry.pool === "string" && parsePoolRange(poolEntry.pool) === null) {
          return `invalid pool "${poolEntry.pool}"`;
        }
      }
      for (const reservation of asRecordArray(subnet.reservations)) {
        if (reservation["subnet-id"] !== undefined) {
          return "unsupported configuration parameter 'subnet-id'";
        }
      }
      const lifetime = subnet["valid-lifetime"];
      const min = subnet["min-valid-lifetime"];
      const max = subnet["max-valid-lifetime"];
      if (
        typeof lifetime === "number" &&
        ((typeof min === "number" && lifetime < min) || (typeof max === "number" && lifetime > max))
      ) {
        return `subnet ${String(subnet.id)}: valid-lifetime ${lifetime} is not between min-valid-lifetime and max-valid-lifetime`;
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
    this.hostReservations = clone(options.hostReservations ?? []);
    const dhcp4 = this.configDoc.Dhcp4;
    if (
      options.hostsDatabase === true &&
      dhcp4 !== null &&
      typeof dhcp4 === "object" &&
      (dhcp4 as Record<string, unknown>)["hosts-database"] === undefined
    ) {
      (dhcp4 as Record<string, unknown>)["hosts-database"] = {
        type: "mysql",
        name: "kea",
        host: "localhost",
        user: "kea",
      };
    }
    normalizeConfig(this.configDoc);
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
        "valid-lft": 1800,
        cltt: 1700000000,
        state: 0,
        "subnet-id": 1,
      },
      {
        "ip-address": "192.0.2.102",
        "hw-address": "02:00:00:00:00:02",
        hostname: "client-2",
        "valid-lft": 1800,
        cltt: 1700000100,
        state: 0,
        "subnet-id": 1,
      },
      {
        "ip-address": "192.0.2.103",
        "hw-address": "02:00:00:00:00:03",
        hostname: "client-3",
        "valid-lft": 1800,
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

  private currentHash(): string {
    return hashJson(this.configDoc).toUpperCase();
  }

  private hasHostsDb(): boolean {
    const daemon = this.configDoc.Dhcp4;
    if (daemon === null || typeof daemon !== "object") return false;
    const record = daemon as Record<string, unknown>;
    return (
      (record["hosts-database"] !== null &&
        typeof record["hosts-database"] === "object") ||
      (Array.isArray(record["hosts-databases"]) && record["hosts-databases"].length > 0)
    );
  }

  /** Hosts of a subnet as host_cmds lists them: config-file entries first, then the database. */
  private hostsOfSubnet(subnetId: number): Record<string, unknown>[] {
    const fromConfig: Record<string, unknown>[] = [];
    for (const subnet of subnetsOf(this.configDoc, "subnet4")) {
      if (Number(subnet.id) !== subnetId) continue;
      for (const reservation of asRecordArray(subnet.reservations)) {
        fromConfig.push({
          "boot-file-name": "",
          "client-classes": [],
          "next-server": "0.0.0.0",
          "option-data": [],
          "server-hostname": "",
          hostname: "",
          ...clone(reservation),
          "subnet-id": subnetId,
        });
      }
    }
    const fromDb = this.hostReservations
      .filter((entry) => Number(entry["subnet-id"]) === subnetId)
      .map((entry) => clone(entry));
    return [...fromConfig, ...fromDb];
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

  private async handle(req: RecordedRequest): Promise<unknown> {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const command = typeof body.command === "string" ? body.command : "";
    const args = (body.arguments ?? {}) as Record<string, unknown>;
    this.commands.push({ command, arguments: body.arguments, service: body.service });
    const hooks = this.hooks();
    if (this.options.failCommand?.command === command) {
      return { result: this.options.failCommand.result, text: "injected failure" };
    }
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
        return {
          result: 0,
          arguments:
            this.options.noHash === true
              ? this.configDoc
              : { ...this.configDoc, hash: this.currentHash() },
        };
      case "config-test": {
        const error = validateConfig(body.arguments);
        if (error !== null) return { result: 1, text: error };
        return { result: 0, text: "Configuration seems sane." };
      }
      case "config-set": {
        this.configSetCount += 1;
        const error = validateConfig(body.arguments);
        if (error !== null) return { result: 1, text: error };
        if (this.options.failVerificationOnce === true && this.configSetCount === 1) {
          this.failNextStatus = true;
        }
        this.configDoc = clone(body.arguments) as Record<string, unknown>;
        normalizeConfig(this.configDoc);
        if (this.options.noHash === true) {
          return { result: 0, text: "Configuration successful." };
        }
        const hash =
          this.options.badSetHashOnce === true && this.configSetCount === 1
            ? "0BAD0BAD0BAD0BAD"
            : this.currentHash();
        return { result: 0, text: "Configuration successful.", arguments: { hash } };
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
        if (args["subnet-id"] === undefined) return { result: 1, text: "'subnet-id' is required" };
        if (args.from !== undefined && args["source-index"] === undefined) {
          return { result: 1, text: "'source-index' is required when 'from' is specified" };
        }
        const all = this.hostsOfSubnet(Number(args["subnet-id"]));
        const limit = Math.max(1, Math.min(Number(args.limit ?? 100), this.options.maxPageSize ?? 1000));
        const offset = Number(args.from ?? 0);
        const hosts = all.slice(offset, offset + limit);
        if (hosts.length === 0) {
          return { result: 3, text: "0 IPv4 host(s) found.", arguments: { count: 0, hosts: [] } };
        }
        return {
          result: 0,
          text: `${hosts.length} IPv4 host(s) found.`,
          arguments: {
            count: hosts.length,
            hosts,
            next: { from: offset + hosts.length, "source-index": 0 },
          },
        };
      }
      case "reservation-get": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        const match = this.hostsOfSubnet(Number(args["subnet-id"])).find((entry) => {
          for (const key of ["ip-address", "hw-address", "hostname", "duid"]) {
            if (args[key] !== undefined && entry[key] !== args[key]) return false;
          }
          return true;
        });
        if (match === undefined) return { result: 3, text: "Host not found." };
        return { result: 0, arguments: match };
      }
      case "reservation-add": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        if (!this.hasHostsDb()) return { result: 1, text: "Host database not available, cannot add host." };
        const reservation = (args.reservation ?? {}) as Record<string, unknown>;
        if (reservation["subnet-id"] === undefined) return { result: 1, text: "'subnet-id' is required" };
        const duplicate = this.hostsOfSubnet(Number(reservation["subnet-id"])).some(
          (entry) =>
            entry["ip-address"] === reservation["ip-address"] ||
            (reservation["hw-address"] !== undefined &&
              entry["hw-address"] === reservation["hw-address"]),
        );
        if (duplicate) return { result: 1, text: "reservation already exists" };
        this.hostReservations.push({
          hostname: "",
          "option-data": [],
          "client-classes": [],
          ...clone(reservation),
        });
        return { result: 0, text: "Host added." };
      }
      case "reservation-update": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        if (!this.hasHostsDb()) {
          return { result: 1, text: "Host database not available, cannot update host." };
        }
        const reservation = (args.reservation ?? {}) as Record<string, unknown>;
        const index = this.hostReservations.findIndex((entry) => {
          if (Number(entry["subnet-id"]) !== Number(reservation["subnet-id"])) return false;
          for (const key of ["hw-address", "duid", "client-id"]) {
            if (reservation[key] !== undefined && entry[key] === reservation[key]) return true;
          }
          return entry["ip-address"] === reservation["ip-address"];
        });
        if (index < 0) return { result: 3, text: "Host not found." };
        this.hostReservations[index] = clone(reservation);
        return { result: 0, text: "Host updated." };
      }
      case "reservation-del": {
        if (!hooks.host_cmds) return { result: 2, text: "command not supported" };
        if (!this.hasHostsDb()) {
          return {
            result: 1,
            text: "Unable to delete a host because there is no hosts-database configured.",
          };
        }
        const byIp = args["subnet-id"] !== undefined && args["ip-address"] !== undefined &&
          Object.keys(args).length === 2;
        const byIdentifier =
          args["subnet-id"] !== undefined &&
          typeof args["identifier-type"] === "string" &&
          args.identifier !== undefined &&
          Object.keys(args).length === 3;
        if (!byIp && !byIdentifier) {
          return {
            result: 1,
            text: "reservation-del accepts only {subnet-id, ip-address} or {subnet-id, identifier-type, identifier}",
          };
        }
        const index = this.hostReservations.findIndex((entry) => {
          if (Number(entry["subnet-id"]) !== Number(args["subnet-id"])) return false;
          if (byIp) return entry["ip-address"] === args["ip-address"];
          return entry[String(args["identifier-type"])] === args.identifier;
        });
        if (index < 0) return { result: 3, text: "Host not found." };
        this.hostReservations.splice(index, 1);
        return { result: 0, text: "Host deleted." };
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

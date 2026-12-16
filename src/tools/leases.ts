import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveServerName } from "../config.js";
import {
  daemonConfig,
  fetchAllLeases,
  fetchConfigArguments,
  fetchStats,
  findLeaseRecords,
  listSubnetReservations,
  normalizeLease,
  subnetConfigs,
  type ToolService,
} from "../kea/data.js";
import { isUnsupportedHookError } from "../kea/hooks.js";
import {
  formatIpv4,
  normalizeMac,
  parsePoolRange,
  poolAddressCount,
} from "../kea/net.js";
import { compactJson, defineTool, type ToolContext } from "./types.js";

const serverSchema = z
  .string()
  .min(1)
  .optional()
  .describe("Configured server name. Defaults to the only server or \"main\".");
const serviceSchema = z
  .enum(["dhcp4", "dhcp6"])
  .optional()
  .describe("Kea daemon: dhcp4 (default) or dhcp6.");

function serviceOf(value: "dhcp4" | "dhcp6" | undefined): ToolService {
  return value ?? "dhcp4";
}

function safeConfig(
  ctx: ToolContext,
  serverName: string,
  service: ToolService,
  cached: { value?: Record<string, unknown> },
): Promise<Record<string, unknown>> {
  if (cached.value !== undefined) return Promise.resolve(cached.value);
  return fetchConfigArguments(ctx.client(serverName), service).then((value) => {
    cached.value = value;
    return value;
  });
}

function roundPercent(part: number, total: number): number | null {
  if (total <= 0) return null;
  return Math.round((part / total) * 1000) / 10;
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_lease_find",
    title: "Find a Kea lease",
    description:
      "Find a DHCP lease by ip, mac (hw-address), hostname, client-id or duid. Uses lease4-get / lease4-get-by-hw-address / lease4-get-by-hostname / lease4-get-by-client-id for dhcp4 and lease6-get / lease6-get-by-duid / lease6-get-by-hostname for dhcp6. Returns normalized leases.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      ip: z.string().min(1).optional().describe("IPv4 or IPv6 lease address."),
      mac: z.string().min(1).optional().describe("Client MAC address (hw-address), dhcp4."),
      hostname: z.string().min(1).optional().describe("Client hostname."),
      clientId: z.string().min(1).optional().describe("DHCPv4 client-id."),
      duid: z.string().min(1).optional().describe("DHCPv6 DUID."),
      raw: z.boolean().optional().describe("Include raw Kea lease records."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const provided = [
        args.ip !== undefined && "ip",
        args.mac !== undefined && "mac",
        args.hostname !== undefined && "hostname",
        args.clientId !== undefined && "clientId",
        args.duid !== undefined && "duid",
      ].filter((entry): entry is string => typeof entry === "string");
      if (provided.length !== 1) {
        throw new Error("provide exactly one of ip, mac, hostname, clientId or duid");
      }
      const by = provided[0] as string;
      const client = ctx.client(serverName);
      let command: string;
      let commandArgs: Record<string, unknown>;

      if (by === "duid" && service === "dhcp4") {
        throw new Error("duid is only supported for dhcp6; use mac for dhcp4");
      }
      if ((by === "mac" || by === "clientId") && service === "dhcp6") {
        throw new Error(`${by} is not supported for dhcp6; use duid for dhcp6 leases`);
      }

      if (service === "dhcp4") {
        if (by === "ip") {
          command = "lease4-get";
          commandArgs = { "ip-address": args.ip };
        } else if (by === "mac") {
          command = "lease4-get-by-hw-address";
          commandArgs = { "hw-address": normalizeMac(args.mac as string) };
        } else if (by === "hostname") {
          command = "lease4-get-by-hostname";
          commandArgs = { hostname: args.hostname };
        } else {
          command = "lease4-get-by-client-id";
          commandArgs = { "client-id": args.clientId };
        }
      } else {
        if (by === "ip") {
          command = "lease6-get";
          commandArgs = { "ip-address": args.ip };
        } else if (by === "duid") {
          command = "lease6-get-by-duid";
          commandArgs = { duid: args.duid };
        } else {
          command = "lease6-get-by-hostname";
          commandArgs = { hostname: args.hostname };
        }
      }

      const { result, leases } = await findLeaseRecords(client, service, command, commandArgs);
      const cached: { value?: Record<string, unknown> } = {};
      let configDoc: Record<string, unknown> | undefined;
      try {
        configDoc = await safeConfig(ctx, serverName, service, cached);
      } catch {
        configDoc = undefined;
      }
      const normalized = leases.map((lease) => normalizeLease(lease, configDoc, service));
      const query: Record<string, unknown> = { [by]: (args as Record<string, unknown>)[by] };

      if (args.raw === true) {
        return compactJson({
          server: serverName,
          service,
          query,
          result,
          leases,
        });
      }
      return compactJson({
        server: serverName,
        service,
        query,
        count: normalized.length,
        leases: normalized,
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_leases_list",
    title: "List leases in a subnet",
    description:
      "List leases of one subnet (lease4-get-page / lease6-get-page), optionally filtered by state (default, declined, expired-reclaimed). Paged with limit (default 100, max 1000).",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      state: z
        .enum(["default", "declined", "expired-reclaimed", "any"])
        .optional()
        .describe("Filter by lease state. Omit or use \"any\" for all states."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe("Maximum number of leases to return (default 100, max 1000)."),
      raw: z.boolean().optional().describe("Include raw Kea lease records."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const limit = args.limit ?? 100;
      const client = ctx.client(serverName);
      const { leases } = await fetchAllLeases(client, service, { subnetId: args.subnetId });
      const filtered = leases.filter((lease) => {
        if (args.state === undefined || args.state === "any") return true;
        const normalized = normalizeLease(lease, undefined, service);
        return normalized.state === args.state;
      });
      const selected = filtered.slice(0, limit);
      let configDoc: Record<string, unknown> | undefined;
      try {
        configDoc = await fetchConfigArguments(client, service);
      } catch {
        configDoc = undefined;
      }

      if (args.raw === true) {
        return compactJson({
          server: serverName,
          service,
          subnetId: args.subnetId,
          state: args.state ?? "any",
          matched: filtered.length,
          returned: selected.length,
          leases: selected,
        });
      }
      return compactJson({
        server: serverName,
        service,
        subnetId: args.subnetId,
        state: args.state ?? "any",
        matched: filtered.length,
        returned: selected.length,
        leases: selected.map((lease) => normalizeLease(lease, configDoc, service)),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_subnets",
    title: "List subnets and utilization",
    description:
      "List configured subnets and pools from config-get with utilization (total, assigned, declined, free, percent) from stat-lease4-get / stat-lease6-get (stat_cmds) or statistic-get-all.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      raw: z.boolean().optional().describe("Include raw subnet configuration objects."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const client = ctx.client(serverName);
      const configDoc = await fetchConfigArguments(client, service);
      const subnets = subnetConfigs(configDoc, service);
      const stats = await fetchStats(client, service);

      let leaseCounts: Map<number, { assigned: number; declined: number }> | undefined;
      const needsLeaseFallback = subnets.some((subnet) => {
        const row = stats.rows.get(subnet.id);
        return row === undefined || row.assigned === undefined || row.declined === undefined;
      });
      if (needsLeaseFallback) {
        try {
          const { leases } = await fetchAllLeases(client, service);
          leaseCounts = new Map();
          for (const lease of leases) {
            const normalized = normalizeLease(lease, undefined, service);
            if (normalized.subnetId === null) continue;
            const entry = leaseCounts.get(normalized.subnetId) ?? { assigned: 0, declined: 0 };
            if (normalized.state === "declined") entry.declined += 1;
            else if (normalized.state === "default") entry.assigned += 1;
            leaseCounts.set(normalized.subnetId, entry);
          }
        } catch (error) {
          if (!isUnsupportedHookError(error)) throw error;
          leaseCounts = undefined;
        }
      }

      const resultSubnets = subnets.map((subnet) => {
        const row = stats.rows.get(subnet.id) ?? {};
        const counts = leaseCounts?.get(subnet.id);
        const total =
          row.total ?? (service === "dhcp4" ? poolAddressCount(subnet.pools) : undefined);
        const assigned = row.assigned ?? counts?.assigned;
        const declined = row.declined ?? counts?.declined;
        let utilization: Record<string, unknown> | null = null;
        if (
          total !== undefined &&
          assigned !== undefined &&
          declined !== undefined
        ) {
          utilization = {
            total,
            assigned,
            declined,
            free: Math.max(total - assigned - declined, 0),
            percent: roundPercent(assigned + declined, total),
          };
        }
        const entry: Record<string, unknown> = {
          id: subnet.id,
          subnet: subnet.subnet,
          pools: subnet.pools,
          reservations: subnet.reservations.length,
          utilization,
        };
        if (args.raw === true) entry.raw = subnet.raw;
        return entry;
      });

      return compactJson({
        server: serverName,
        service,
        statsSource: stats.source,
        subnets: resultSubnets,
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_find_free_ip",
    title: "Find free IP addresses",
    description:
      "Find the next free IPv4 addresses in a subnet: pool addresses minus leases minus reservations. Supports dhcp4 only.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("Number of free addresses to return (default 10, max 100)."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      if (service !== "dhcp4") {
        throw new Error("kea_find_free_ip currently supports dhcp4 only");
      }
      const limit = args.limit ?? 10;
      const client = ctx.client(serverName);
      const configDoc = await fetchConfigArguments(client, service);
      const subnet = subnetConfigs(configDoc, service).find((entry) => entry.id === args.subnetId);
      if (subnet === undefined) {
        const ids = subnetConfigs(configDoc, service).map((entry) => entry.id);
        throw new Error(`subnet ${args.subnetId} not found; configured subnet ids: ${ids.join(", ") || "(none)"}`);
      }
      const pools = subnet.pools
        .map((pool) => parsePoolRange(pool))
        .filter((range): range is NonNullable<typeof range> => range !== null);
      if (pools.length === 0) {
        throw new Error(`subnet ${args.subnetId} has no IPv4 pools`);
      }

      const { leases } = await fetchAllLeases(client, service, { subnetId: args.subnetId });
      const { reservations } = await listSubnetReservations(
        client,
        service,
        args.subnetId,
        configDoc,
      );
      const used = new Set<string>();
      for (const lease of leases) {
        if (typeof lease["ip-address"] === "string") used.add(lease["ip-address"]);
      }
      for (const reservation of reservations) {
        if (typeof reservation["ip-address"] === "string") used.add(reservation["ip-address"]);
      }

      const free: string[] = [];
      let checked = 0;
      let truncated = false;
      for (const pool of pools) {
        for (let value = pool.start; value <= pool.end; value += 1) {
          checked += 1;
          if (checked > 1_000_000) {
            truncated = true;
            break;
          }
          const ip = formatIpv4(value);
          if (!used.has(ip)) {
            free.push(ip);
            if (free.length >= limit) break;
          }
        }
        if (free.length >= limit || truncated) break;
      }

      return compactJson({
        server: serverName,
        service,
        subnetId: subnet.id,
        subnet: subnet.subnet,
        pools: subnet.pools,
        usedLeases: leases.length,
        usedReservations: reservations.length,
        free,
        ...(truncated ? { truncated: true } : {}),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_diagnose_client",
    title: "Diagnose client lease problems (heuristic)",
    description:
      "Heuristic check why a client (MAC) may not get a lease: reserved address, reservation conflicts, pool exhaustion, declined addresses, client-class and subnet selection. Not a replacement for Kea logs.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      mac: z.string().min(1).describe("Client MAC address."),
      hostname: z.string().min(1).optional().describe("Client hostname."),
      subnetId: z.number().int().nonnegative().optional().describe("Limit checks to one subnet."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const client = ctx.client(serverName);
      const configDoc = await fetchConfigArguments(client, service);
      const daemon = daemonConfig(configDoc, service);
      const subnets = subnetConfigs(configDoc, service);
      const mac = normalizeMac(args.mac);
      const findings: Array<{ code: string; severity: string; message: string }> = [];
      const add = (code: string, severity: "blocker" | "warning" | "info", message: string) => {
        findings.push({ code, severity, message });
      };

      if (subnets.length === 0) {
        add("no-subnets", "blocker", `no subnets are configured for ${service}`);
      }
      const selectedSubnets =
        args.subnetId !== undefined
          ? subnets.filter((subnet) => subnet.id === args.subnetId)
          : subnets;
      if (args.subnetId !== undefined && selectedSubnets.length === 0) {
        add(
          "unknown-subnet",
          "blocker",
          `subnet ${args.subnetId} is not configured; ids: ${subnets.map((s) => s.id).join(", ") || "(none)"}`,
        );
      }

      const reservationBySubnet = new Map<
        number,
        { source: string; reservations: Record<string, unknown>[] }
      >();
      for (const subnet of selectedSubnets) {
        try {
          const list = await listSubnetReservations(client, service, subnet.id, configDoc);
          reservationBySubnet.set(subnet.id, list);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          add("reservation-read", "warning", `could not read reservations for subnet ${subnet.id}: ${message}`);
        }
      }

      const clientReservations: Array<{ subnetId: number; reservation: Record<string, unknown> }> = [];
      const ipOwners = new Map<string, Array<{ subnetId: number; mac?: string; hostname?: string }>>();
      for (const [subnetId, list] of reservationBySubnet) {
        for (const reservation of list.reservations) {
          const reservationMac =
            typeof reservation["hw-address"] === "string"
              ? normalizeMac(reservation["hw-address"])
              : undefined;
          const reservationHostname =
            typeof reservation.hostname === "string" ? reservation.hostname : undefined;
          if (
            reservationMac === mac ||
            (args.hostname !== undefined && reservationHostname === args.hostname)
          ) {
            clientReservations.push({ subnetId, reservation });
          }
          if (typeof reservation["ip-address"] === "string") {
            const owners = ipOwners.get(reservation["ip-address"]) ?? [];
            owners.push({ subnetId, mac: reservationMac, hostname: reservationHostname });
            ipOwners.set(reservation["ip-address"], owners);
          }
          if (typeof reservation["ip-address"] === "string") {
            const subnet = subnets.find((entry) => entry.id === subnetId);
            if (subnet !== undefined && !subnetContainsAddress(subnet.subnet, reservation["ip-address"])) {
              if (reservationMac === mac) {
                add(
                  "reservation-outside-subnet",
                  "blocker",
                  `reservation ${reservation["ip-address"]} for ${mac} is outside subnet ${subnet.subnet}`,
                );
              }
            }
          }
        }
      }
      for (const [ip, owners] of ipOwners) {
        if (owners.length > 1) {
          const distinctMacs = new Set(owners.map((owner) => owner.mac ?? `host:${owner.hostname ?? "?"}`));
          if (distinctMacs.size > 1) {
            add(
              "reservation-ip-conflict",
              "blocker",
              `reservation ip ${ip} is assigned to multiple clients: ${[...distinctMacs].join(", ")}`,
            );
          }
        }
      }
      if (clientReservations.length > 1) {
        add(
          "multiple-reservations",
          "warning",
          `client ${mac} has ${clientReservations.length} reservations (subnets ${clientReservations.map((entry) => entry.subnetId).join(", ")})`,
        );
      }
      for (const entry of clientReservations) {
        add(
          "reservation",
          "info",
          `reservation found in subnet ${entry.subnetId}: ${JSON.stringify(entry.reservation)}`,
        );
      }

      try {
        if (service === "dhcp4") {
          const { leases } = await findLeaseRecords(client, service, "lease4-get-by-hw-address", {
            "hw-address": mac,
          });
          if (leases.length > 0) {
            for (const lease of leases) {
              const normalized = normalizeLease(lease, configDoc, service);
              add(
                "lease",
                normalized.state === "declined" ? "warning" : "info",
                `lease ${normalized.ip} exists (state ${normalized.state}, expires ${normalized.expiresAt ?? "unknown"})`,
              );
            }
          } else {
            add("no-lease", "info", `no DHCPv4 lease found for ${mac}`);
          }
        }
      } catch (error) {
        if (isUnsupportedHookError(error)) {
          add("lease-cmds-missing", "warning", "lease_cmds hook not loaded; lease checks skipped");
        } else {
          throw error;
        }
      }

      let stats;
      try {
        stats = await fetchStats(client, service);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        add("stats-error", "warning", `could not read subnet statistics: ${message}`);
        stats = { source: "none" as const, rows: new Map() };
      }

      for (const subnet of selectedSubnets) {
        const row = stats.rows.get(subnet.id);
        const total = row?.total ?? (service === "dhcp4" ? poolAddressCount(subnet.pools) : undefined);
        const assigned = row?.assigned;
        const declined = row?.declined;
        if (total !== undefined && total > 0 && assigned !== undefined && declined !== undefined) {
          const used = assigned + declined;
          if (used >= total) {
            add(
              "pool-exhausted",
              "blocker",
              `subnet ${subnet.id} (${subnet.subnet}) pool is exhausted: ${assigned} assigned, ${declined} declined of ${total}`,
            );
          } else if (used / total >= 0.9) {
            add(
              "pool-nearly-exhausted",
              "warning",
              `subnet ${subnet.id} (${subnet.subnet}) pool is ${Math.round((used / total) * 100)}% used`,
            );
          }
        }
        if (declined !== undefined && declined > 0) {
          add(
            "declined-addresses",
            "warning",
            `subnet ${subnet.id} has ${declined} declined address(es); Kea excludes them from allocation`,
          );
        }
        const requireClasses = subnet.raw["require-client-classes"];
        if (Array.isArray(requireClasses) && requireClasses.length > 0) {
          add(
            "client-class-required",
            "warning",
            `subnet ${subnet.id} requires client class(es) ${requireClasses.join(", ")}; verify client classification/relay options`,
          );
        } else if (typeof subnet.raw["client-class"] === "string") {
          add(
            "client-class",
            "info",
            `subnet ${subnet.id} is in client class "${subnet.raw["client-class"]}"`,
          );
        }
      }

      const interfacesConfig = daemon["interfaces-config"];
      if (interfacesConfig !== undefined && typeof interfacesConfig === "object") {
        add(
          "subnet-selection",
          "info",
          `interface configuration: ${JSON.stringify(interfacesConfig)}; subnet selection depends on the receiving interface or relay address`,
        );
      }
      if (findings.filter((entry) => entry.severity !== "info").length === 0) {
        add(
          "no-obvious-cause",
          "info",
          "no obvious problem found by this heuristic; check Kea logs, relay configuration and firewall",
        );
      }

      const count = (severity: string) =>
        findings.filter((entry) => entry.severity === severity).length;
      return compactJson({
        heuristic: true,
        note: "Heuristic result based on configuration, reservations, leases and statistics. Always verify with Kea logs.",
        server: serverName,
        service,
        client: { mac, ...(args.hostname !== undefined ? { hostname: args.hostname } : {}) },
        summary: {
          blockers: count("blocker"),
          warnings: count("warning"),
          infos: count("info"),
        },
        findings,
      });
    },
  });
}

function subnetContainsAddress(subnetCidr: string, ip: string): boolean {
  const [netPart, prefixPart] = subnetCidr.split("/");
  if (netPart === undefined || prefixPart === undefined) return false;
  const parts = (value: string) => value.split(".").map((part) => Number(part));
  const net = parts(netPart);
  const addr = parts(ip);
  if (net.length !== 4 || addr.length !== 4 || net.some(Number.isNaN) || addr.some(Number.isNaN)) {
    return false;
  }
  const prefix = Number(prefixPart);
  if (!Number.isFinite(prefix) || prefix < 0 || prefix > 32) return false;
  const toNumber = (arr: number[]) =>
    ((arr[0] as number) * 256 ** 3) + ((arr[1] as number) * 256 ** 2) + ((arr[2] as number) * 256) + (arr[3] as number);
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (toNumber(net) & mask) === (toNumber(addr) & mask);
}

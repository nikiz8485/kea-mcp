import {
  detectCapabilities,
  type KeaClient,
  type KeaResult,
} from "./client.js";
import { isUnsupportedHookError, withHookHint } from "./hooks.js";

export type ToolService = "dhcp4" | "dhcp6";

export function daemonKey(service: ToolService): "Dhcp4" | "Dhcp6" {
  return service === "dhcp4" ? "Dhcp4" : "Dhcp6";
}

export async function fetchConfigArguments(
  client: KeaClient,
  service: ToolService,
): Promise<Record<string, unknown>> {
  const response = await client.command(service, "config-get");
  const args = response.arguments;
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error(`config-get returned no configuration object for ${service}`);
  }
  return args as Record<string, unknown>;
}

export function daemonConfig(
  configDoc: Record<string, unknown>,
  service: ToolService,
): Record<string, unknown> {
  const key = daemonKey(service);
  const daemon = configDoc[key];
  if (daemon === null || typeof daemon !== "object" || Array.isArray(daemon)) {
    throw new Error(`configuration has no "${key}" section`);
  }
  return daemon as Record<string, unknown>;
}

export interface SubnetConfig {
  id: number;
  subnet: string;
  pools: string[];
  reservations: Record<string, unknown>[];
  raw: Record<string, unknown>;
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

export function subnetConfigs(
  configDoc: Record<string, unknown>,
  service: ToolService,
): SubnetConfig[] {
  const daemon = daemonConfig(configDoc, service);
  const key = service === "dhcp4" ? "subnet4" : "subnet6";
  const rawSubnets = asRecordArray(daemon[key]);
  return rawSubnets.map((raw) => {
    const pools: string[] = [];
    for (const poolEntry of asRecordArray(raw.pools)) {
      if (typeof poolEntry.pool === "string") pools.push(poolEntry.pool);
    }
    const id = typeof raw.id === "number" ? raw.id : Number(raw.id);
    return {
      id: Number.isFinite(id) ? id : 0,
      subnet: typeof raw.subnet === "string" ? raw.subnet : "",
      pools,
      reservations: asRecordArray(raw.reservations),
      raw,
    };
  });
}

export interface NormalizedLease {
  ip: string;
  mac?: string;
  duid?: string;
  clientId?: string;
  hostname?: string;
  subnetId: number | null;
  prefix?: string;
  state: string;
  stateCode: number;
  validLifetime?: number;
  cltt?: number;
  expiresAt: string | null;
}

const STATE_NAMES: Record<number, string> = {
  0: "default",
  1: "declined",
  2: "expired-reclaimed",
};

export function normalizeLease(
  lease: Record<string, unknown>,
  configDoc?: Record<string, unknown>,
  service: ToolService = "dhcp4",
): NormalizedLease {
  const ip = typeof lease["ip-address"] === "string" ? lease["ip-address"] : "";
  const stateCode = typeof lease.state === "number" ? lease.state : 0;
  const validLifetime =
    typeof lease["valid-lifetime"] === "number" ? lease["valid-lifetime"] : undefined;
  const cltt = typeof lease.cltt === "number" ? lease.cltt : undefined;
  const subnetIdRaw = lease["subnet-id"];
  const subnetId =
    typeof subnetIdRaw === "number"
      ? subnetIdRaw
      : typeof subnetIdRaw === "string" && /^\d+$/.test(subnetIdRaw)
        ? Number(subnetIdRaw)
        : null;
  let prefix: string | undefined;
  if (configDoc !== undefined && subnetId !== null) {
    const subnet = subnetConfigs(configDoc, service).find((entry) => entry.id === subnetId);
    if (subnet !== undefined) prefix = subnet.subnet;
  }
  const normalized: NormalizedLease = {
    ip,
    subnetId,
    state: STATE_NAMES[stateCode] ?? `unknown(${stateCode})`,
    stateCode,
    expiresAt:
      cltt !== undefined && validLifetime !== undefined
        ? new Date((cltt + validLifetime) * 1000).toISOString()
        : null,
  };
  if (typeof lease["hw-address"] === "string") normalized.mac = lease["hw-address"];
  if (typeof lease.duid === "string") normalized.duid = lease.duid;
  if (typeof lease["client-id"] === "string") normalized.clientId = lease["client-id"];
  if (typeof lease.hostname === "string" && lease.hostname.length > 0) {
    normalized.hostname = lease.hostname;
  }
  if (prefix !== undefined) normalized.prefix = prefix;
  if (validLifetime !== undefined) normalized.validLifetime = validLifetime;
  if (cltt !== undefined) normalized.cltt = cltt;
  return normalized;
}

export function extractLeaseRecords(response: KeaResult): Record<string, unknown>[] {
  if (response.result === 3) return [];
  const args = response.arguments;
  if (args === null || args === undefined) return [];
  if (Array.isArray(args)) return asRecordArray(args);
  if (typeof args !== "object") return [];
  const record = args as Record<string, unknown>;
  if (Array.isArray(record.leases)) return asRecordArray(record.leases);
  if (Array.isArray(record.hosts)) return asRecordArray(record.hosts);
  if (typeof record["ip-address"] === "string") return [record];
  return [];
}

export async function findLeaseRecords(
  client: KeaClient,
  service: ToolService,
  command: string,
  args: Record<string, unknown>,
): Promise<{ result: number; leases: Record<string, unknown>[] }> {
  return withHookHint("lease_cmds", async () => {
    const response = await client.command(service, command, args);
    return { result: response.result, leases: extractLeaseRecords(response) };
  });
}

export interface FetchLeasesOptions {
  subnetId?: number;
  limit?: number;
  maxPages?: number;
}

/** Fetches leases with lease4-get-page / lease6-get-page, optionally filtered by subnet. */
export async function fetchAllLeases(
  client: KeaClient,
  service: ToolService,
  options: FetchLeasesOptions = {},
): Promise<{ leases: Record<string, unknown>[]; duplicatesSkipped: number }> {
  const command = service === "dhcp4" ? "lease4-get-page" : "lease6-get-page";
  const pageSize = Math.min(Math.max(options.limit ?? 500, 1), 1000);
  const maxPages = options.maxPages ?? 200;
  const seen = new Set<string>();
  const leases: Record<string, unknown>[] = [];
  let duplicatesSkipped = 0;
  let from = "start";

  return withHookHint("lease_cmds", async () => {
    for (let page = 0; page < maxPages; page += 1) {
      const response = await client.command(service, command, { from, limit: pageSize });
      if (response.result === 3) break;
      const batch = extractLeaseRecords(response);
      if (batch.length === 0) break;
      let added = 0;
      for (const lease of batch) {
        const ip = typeof lease["ip-address"] === "string" ? lease["ip-address"] : "";
        if (ip.length > 0 && seen.has(ip)) {
          duplicatesSkipped += 1;
          continue;
        }
        if (ip.length > 0) seen.add(ip);
        added += 1;
        if (options.subnetId !== undefined) {
          const subnetId = lease["subnet-id"];
          if (subnetId !== undefined && Number(subnetId) !== options.subnetId) continue;
        }
        leases.push(lease);
      }
      if (options.limit !== undefined && leases.length >= options.limit) {
        leases.splice(options.limit);
        break;
      }
      if (added === 0) break;
      const last = batch[batch.length - 1]?.["ip-address"];
      if (typeof last !== "string" || last === from) break;
      from = last;
    }
    return { leases, duplicatesSkipped };
  });
}

export async function hostCmdsAvailable(
  client: KeaClient,
  service: ToolService,
): Promise<boolean> {
  try {
    const caps = await detectCapabilities(client, service);
    return caps.hooks.host_cmds;
  } catch {
    return false;
  }
}

export interface ReservationList {
  source: "host_cmds" | "config";
  reservations: Record<string, unknown>[];
}

function extractReservations(response: KeaResult): {
  reservations: Record<string, unknown>[];
  next: string | number | undefined;
} {
  if (response.result === 3) return { reservations: [], next: undefined };
  const args = response.arguments;
  if (args === null || args === undefined) return { reservations: [], next: undefined };
  if (Array.isArray(args)) return { reservations: asRecordArray(args), next: undefined };
  if (typeof args !== "object") return { reservations: [], next: undefined };
  const record = args as Record<string, unknown>;
  const reservations = Array.isArray(record.reservations)
    ? asRecordArray(record.reservations)
    : Array.isArray(record.hosts)
      ? asRecordArray(record.hosts)
      : typeof record["ip-address"] === "string"
        ? [record]
        : [];
  const nextRaw = record.next ?? record.from;
  const next = typeof nextRaw === "string" || typeof nextRaw === "number" ? nextRaw : undefined;
  return { reservations, next };
}

export async function listSubnetReservations(
  client: KeaClient,
  service: ToolService,
  subnetId: number,
  configDoc?: Record<string, unknown>,
): Promise<ReservationList> {
  if (await hostCmdsAvailable(client, service)) {
    try {
      const reservations: Record<string, unknown>[] = [];
      let from: string | number = "start";
      for (let page = 0; page < 50; page += 1) {
        const args: Record<string, unknown> = { "subnet-id": subnetId, limit: 500 };
        if (from !== "start") args.from = from;
        const response = await client.command(service, "reservation-get-page", args);
        if (response.result === 3) break;
        const batch = extractReservations(response);
        reservations.push(...batch.reservations);
        if (batch.next === undefined || batch.next === from || batch.reservations.length === 0) break;
        from = batch.next;
      }
      return { source: "host_cmds", reservations };
    } catch (error) {
      if (!isUnsupportedHookError(error)) throw error;
    }
  }

  const doc = configDoc ?? (await fetchConfigArguments(client, service));
  const daemon = daemonConfig(doc, service);
  const fromSubnets = subnetConfigs(doc, service)
    .filter((subnet) => subnet.id === subnetId)
    .flatMap((subnet) => subnet.reservations);
  const topLevel = asRecordArray(daemon.reservations).filter((entry) => {
    const id = entry["subnet-id"];
    return id !== undefined && Number(id) === subnetId;
  });
  return { source: "config", reservations: [...fromSubnets, ...topLevel] };
}

export interface StatRow {
  total?: number;
  assigned?: number;
  declined?: number;
}

function toNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

export function extractStatsFromStatCommand(value: unknown): Map<number, StatRow> {
  const stats = new Map<number, StatRow>();
  if (value === null || typeof value !== "object") return stats;
  const resultSet = (value as Record<string, unknown>)["result-set"];
  if (resultSet === null || typeof resultSet !== "object") return stats;
  const record = resultSet as Record<string, unknown>;
  const columns = Array.isArray(record.columns)
    ? record.columns.map((column) => String(column).toLowerCase())
    : [];
  const rows = Array.isArray(record.rows) ? record.rows : [];
  const indexOf = (...names: string[]): number => columns.findIndex((c) => names.includes(c));
  const subnetIdx = indexOf("subnet-id", "subnet_id", "id");
  const totalIdx = indexOf("total-addresses", "total-nas", "total");
  const assignedIdx = indexOf("assigned-addresses", "assigned-nas", "assigned");
  const declinedIdx = indexOf("declined-addresses", "declined-nas", "declined");

  for (const row of rows) {
    if (Array.isArray(row)) {
      const subnetKey = subnetIdx >= 0 ? toNumber(row[subnetIdx]) : undefined;
      if (subnetKey === undefined) continue;
      stats.set(subnetKey, {
        total: totalIdx >= 0 ? toNumber(row[totalIdx]) : undefined,
        assigned: assignedIdx >= 0 ? toNumber(row[assignedIdx]) : undefined,
        declined: declinedIdx >= 0 ? toNumber(row[declinedIdx]) : undefined,
      });
    } else if (row !== null && typeof row === "object") {
      const obj = row as Record<string, unknown>;
      const subnetKey = toNumber(obj["subnet-id"] ?? obj["subnet_id"] ?? obj.id);
      if (subnetKey === undefined) continue;
      stats.set(subnetKey, {
        total: toNumber(obj["total-addresses"] ?? obj["total-nas"] ?? obj.total),
        assigned: toNumber(obj["assigned-addresses"] ?? obj["assigned-nas"] ?? obj.assigned),
        declined: toNumber(obj["declined-addresses"] ?? obj["declined-nas"] ?? obj.declined),
      });
    }
  }
  return stats;
}

export function extractStatsFromStatisticGetAll(value: unknown): Map<number, StatRow> {
  const stats = new Map<number, StatRow>();
  if (value === null || typeof value !== "object" || Array.isArray(value)) return stats;
  for (const [key, rawSamples] of Object.entries(value as Record<string, unknown>)) {
    const match = /^subnet\[(\d+)\]\.(total|assigned|declined)-(?:addresses|nas)$/.exec(key);
    if (match === null) continue;
    const subnetId = Number(match[1]);
    const field = match[2] as "total" | "assigned" | "declined";
    let sample: unknown = rawSamples;
    if (Array.isArray(rawSamples) && rawSamples.length > 0) {
      const last = rawSamples[rawSamples.length - 1];
      if (Array.isArray(last)) sample = last[1];
      else if (last !== null && typeof last === "object") {
        sample = (last as Record<string, unknown>).value ?? (last as Record<string, unknown>)[1];
      } else sample = last;
    }
    const number = toNumber(sample);
    if (number === undefined) continue;
    const row = stats.get(subnetId) ?? {};
    row[field] = number;
    stats.set(subnetId, row);
  }
  return stats;
}

export async function fetchStats(
  client: KeaClient,
  service: ToolService,
): Promise<{ source: "stat_cmds" | "statistic-get-all" | "none"; rows: Map<number, StatRow> }> {
  const statCommand = service === "dhcp4" ? "stat-lease4-get" : "stat-lease6-get";
  try {
    const response = await client.command(service, statCommand);
    if (response.result === 0) {
      const rows = extractStatsFromStatCommand(response.arguments);
      if (rows.size > 0) return { source: "stat_cmds", rows };
    }
  } catch (error) {
    if (!isUnsupportedHookError(error)) throw error;
  }
  try {
    const response = await client.command(service, "statistic-get-all", {});
    if (response.result === 0) {
      const rows = extractStatsFromStatisticGetAll(response.arguments);
      if (rows.size > 0) return { source: "statistic-get-all", rows };
    }
  } catch (error) {
    if (!isUnsupportedHookError(error)) throw error;
  }
  return { source: "none", rows: new Map() };
}

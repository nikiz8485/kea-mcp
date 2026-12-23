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

/** Returns a shallow copy of a config-get document without Kea's top-level "hash" key. */
export function stripHash(doc: Record<string, unknown>): Record<string, unknown> {
  const { hash: _hash, ...rest } = doc;
  return rest;
}

export interface ConfigWithHash {
  /** The configuration document without the "hash" key (usable for config-test / config-set). */
  config: Record<string, unknown>;
  /** Kea's own hash of the running configuration, when Kea (2.4 or newer) reports one. */
  hash?: string;
}

export async function fetchConfigWithHash(
  client: KeaClient,
  service: ToolService,
): Promise<ConfigWithHash> {
  const response = await client.command(service, "config-get");
  const args = response.arguments;
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    throw new Error(`config-get returned no configuration object for ${service}`);
  }
  const doc = args as Record<string, unknown>;
  const hash = typeof doc.hash === "string" && doc.hash.length > 0 ? doc.hash : undefined;
  return { config: stripHash(doc), ...(hash !== undefined ? { hash } : {}) };
}

/** Returns the config-get document without the "hash" key. */
export async function fetchConfigArguments(
  client: KeaClient,
  service: ToolService,
): Promise<Record<string, unknown>> {
  return (await fetchConfigWithHash(client, service)).config;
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

/**
 * Returns every subnet object of a daemon section by reference: the top-level
 * subnet4/subnet6 array first, then the subnets inside shared-networks.
 */
export function allSubnets(
  daemon: Record<string, unknown>,
  service: ToolService,
): Record<string, unknown>[] {
  const key = service === "dhcp4" ? "subnet4" : "subnet6";
  const subnets = asRecordArray(daemon[key]);
  for (const network of asRecordArray(daemon["shared-networks"])) {
    subnets.push(...asRecordArray(network[key]));
  }
  return subnets;
}

export function subnetConfigs(
  configDoc: Record<string, unknown>,
  service: ToolService,
): SubnetConfig[] {
  const daemon = daemonConfig(configDoc, service);
  const rawSubnets = allSubnets(daemon, service);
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
  const validLifetimeRaw = lease["valid-lft"] ?? lease["valid-lifetime"];
  const validLifetime = typeof validLifetimeRaw === "number" ? validLifetimeRaw : undefined;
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

/** True when the daemon section configures a hosts database (hosts-database or hosts-databases). */
export function hasHostsDatabase(daemon: Record<string, unknown>): boolean {
  const single = daemon["hosts-database"];
  if (single !== null && typeof single === "object" && !Array.isArray(single)) return true;
  return Array.isArray(daemon["hosts-databases"]) && daemon["hosts-databases"].length > 0;
}

/** True when two reservation objects (of any shape) describe the same host entry. */
export function sameReservation(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): boolean {
  if (a["ip-address"] !== b["ip-address"]) return false;
  const identifiers = ["hw-address", "duid", "client-id", "circuit-id", "flex-id"];
  for (const key of identifiers) {
    const left = a[key];
    const right = b[key];
    if (typeof left === "string" || typeof right === "string") {
      if (typeof left !== "string" || typeof right !== "string") return false;
      if (left.toLowerCase().replace(/[:-]/g, "") !== right.toLowerCase().replace(/[:-]/g, "")) {
        return false;
      }
    }
  }
  return true;
}

interface ReservationCursor {
  from: number | string;
  sourceIndex: number | string;
}

function extractReservationPage(response: KeaResult): {
  hosts: Record<string, unknown>[];
  next: ReservationCursor | undefined;
} {
  if (response.result === 3) return { hosts: [], next: undefined };
  const args = response.arguments;
  if (args === null || typeof args !== "object" || Array.isArray(args)) {
    return { hosts: [], next: undefined };
  }
  const record = args as Record<string, unknown>;
  const hosts = asRecordArray(record.hosts);
  const next = record.next;
  if (next === null || typeof next !== "object" || Array.isArray(next)) {
    return { hosts, next: undefined };
  }
  const nextRecord = next as Record<string, unknown>;
  const from = nextRecord.from;
  const sourceIndex = nextRecord["source-index"];
  if (
    (typeof from !== "number" && typeof from !== "string") ||
    (typeof sourceIndex !== "number" && typeof sourceIndex !== "string")
  ) {
    return { hosts, next: undefined };
  }
  return { hosts, next: { from, sourceIndex } };
}

const RESERVATION_PAGE_SIZE = 500;
const RESERVATION_MAX_PAGES = 10_000;

/** Reads all reservations of a subnet with reservation-get-page, following the "next" cursor. */
async function pageReservations(
  client: KeaClient,
  service: ToolService,
  subnetId: number,
): Promise<Record<string, unknown>[]> {
  const hosts: Record<string, unknown>[] = [];
  let cursor: ReservationCursor = { from: 0, sourceIndex: 0 };
  for (let page = 0; page < RESERVATION_MAX_PAGES; page += 1) {
    const response = await client.command(service, "reservation-get-page", {
      "subnet-id": subnetId,
      limit: RESERVATION_PAGE_SIZE,
      from: cursor.from,
      "source-index": cursor.sourceIndex,
    });
    const batch = extractReservationPage(response);
    if (response.result === 3 || batch.hosts.length === 0) return hosts;
    hosts.push(...batch.hosts);
    const next = batch.next;
    if (next === undefined) return hosts;
    if (next.from === cursor.from && next.sourceIndex === cursor.sourceIndex) return hosts;
    cursor = next;
  }
  throw new Error(
    `reservation-get-page for subnet ${subnetId} did not finish after ${RESERVATION_MAX_PAGES} pages`,
  );
}

/**
 * Lists all reservations of a subnet. With host_cmds loaded this pages through
 * reservation-get-page (which includes config-file reservations); config-file
 * reservations that the listing does not contain are added, so the result always
 * covers the database and the configuration file.
 */
export async function listSubnetReservations(
  client: KeaClient,
  service: ToolService,
  subnetId: number,
  configDoc?: Record<string, unknown>,
): Promise<ReservationList> {
  const doc = configDoc ?? (await fetchConfigArguments(client, service));
  const fromConfig = subnetConfigs(doc, service)
    .filter((subnet) => subnet.id === subnetId)
    .flatMap((subnet) => subnet.reservations);

  if (await hostCmdsAvailable(client, service)) {
    try {
      const listed = await pageReservations(client, service, subnetId);
      const missing = fromConfig.filter(
        (entry) => !listed.some((host) => sameReservation(host, entry)),
      );
      return { source: "host_cmds", reservations: [...listed, ...missing] };
    } catch (error) {
      if (!isUnsupportedHookError(error)) throw error;
    }
  }
  return { source: "config", reservations: fromConfig };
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

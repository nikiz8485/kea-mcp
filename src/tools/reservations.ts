import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { resolveServerName } from "../config.js";
import { applyConfigWithRollback, saveBackup } from "../kea/configflow.js";
import {
  daemonConfig,
  fetchConfigArguments,
  findLeaseRecords,
  listSubnetReservations,
  normalizeLease,
  subnetConfigs,
  type ToolService,
} from "../kea/data.js";
import { isUnsupportedHookError } from "../kea/hooks.js";
import { cloneJson, hashJson, stableStringify } from "../kea/json.js";
import { ipInCidr, normalizeMac } from "../kea/net.js";
import { createConfirmToken, hashValue, TOKEN_TTL_MS, verifyConfirmToken } from "../token.js";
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

const identifySchema = z
  .object({
    ip: z.string().min(1).optional(),
    mac: z.string().min(1).optional(),
    hostname: z.string().min(1).optional(),
    duid: z.string().min(1).optional(),
  })
  .strict();

function serviceOf(value: "dhcp4" | "dhcp6" | undefined): ToolService {
  return value ?? "dhcp4";
}

function asRecordArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function normalizeReservation(entry: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (typeof entry["ip-address"] === "string") out.ip = entry["ip-address"];
  if (typeof entry["hw-address"] === "string") out.mac = normalizeMac(entry["hw-address"]);
  if (typeof entry.hostname === "string" && entry.hostname.length > 0) out.hostname = entry.hostname;
  if (typeof entry.duid === "string") out.duid = entry.duid;
  if (typeof entry["client-id"] === "string") out.clientId = entry["client-id"];
  if (entry["subnet-id"] !== undefined) out.subnetId = Number(entry["subnet-id"]);
  return out;
}

function buildRecord(
  subnetId: number,
  fields: {
    ip?: string;
    mac?: string;
    hostname?: string;
    duid?: string;
    clientId?: string;
  },
): Record<string, unknown> {
  const record: Record<string, unknown> = { "subnet-id": subnetId };
  if (fields.ip !== undefined) record["ip-address"] = fields.ip;
  if (fields.mac !== undefined) record["hw-address"] = normalizeMac(fields.mac);
  if (fields.hostname !== undefined) record.hostname = fields.hostname;
  if (fields.duid !== undefined) record.duid = fields.duid;
  if (fields.clientId !== undefined) record["client-id"] = fields.clientId;
  return record;
}

function buildIdentify(identify: {
  ip?: string;
  mac?: string;
  hostname?: string;
  duid?: string;
}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (identify.ip !== undefined) out["ip-address"] = identify.ip;
  if (identify.mac !== undefined) out["hw-address"] = normalizeMac(identify.mac);
  if (identify.hostname !== undefined) out.hostname = identify.hostname;
  if (identify.duid !== undefined) out.duid = identify.duid;
  return out;
}

function matchesReservation(
  reservation: Record<string, unknown>,
  identify: Record<string, unknown>,
): boolean {
  const entries = Object.entries(identify);
  if (entries.length === 0) return false;
  for (const [key, value] of entries) {
    if (key === "hw-address") {
      if (
        typeof reservation["hw-address"] !== "string" ||
        normalizeMac(reservation["hw-address"]) !== normalizeMac(String(value))
      ) {
        return false;
      }
    } else if (reservation[key] !== value) {
      return false;
    }
  }
  return true;
}

function ipInsideSubnet(subnet: string, ip: string): boolean {
  if (subnet.includes(":")) return true;
  return ipInCidr(ip, subnet);
}

interface ReservationContext {
  client: ReturnType<ToolContext["client"]>;
  serverName: string;
  service: ToolService;
  subnetId: number;
  configDoc: Record<string, unknown>;
  subnet: { id: number; subnet: string; raw: Record<string, unknown> };
}

function locateSubnet(
  ctx: ToolContext,
  serverName: string,
  service: ToolService,
  subnetId: number,
  configDoc: Record<string, unknown>,
): { id: number; subnet: string; raw: Record<string, unknown> } {
  const match = subnetConfigs(configDoc, service).find((entry) => entry.id === subnetId);
  if (match === undefined) {
    const ids = subnetConfigs(configDoc, service).map((entry) => entry.id);
    throw new Error(`subnet ${subnetId} not found; configured subnet ids: ${ids.join(", ") || "(none)"}`);
  }
  return { id: match.id, subnet: match.subnet, raw: match.raw };
}

interface StateSnapshot {
  source: "host_cmds" | "config";
  reservations: Record<string, unknown>[];
  hash: string;
}

async function takeStateSnapshot(
  client: ReservationContext["client"],
  service: ToolService,
  subnetId: number,
  configDoc: Record<string, unknown>,
  ip?: string,
): Promise<StateSnapshot> {
  const list = await listSubnetReservations(client, service, subnetId, configDoc);
  const normalized = list.reservations
    .map((entry) => normalizeReservation(entry))
    .sort((a, b) => stableStringify(a).localeCompare(stableStringify(b)));
  let lease: unknown = null;
  if (ip !== undefined) {
    const command = service === "dhcp4" ? "lease4-get" : "lease6-get";
    try {
      const found = await findLeaseRecords(client, service, command, { "ip-address": ip });
      const record = found.leases[0];
      if (record !== undefined) {
        const normalizedLease = normalizeLease(record, configDoc, service);
        lease = {
          ip: normalizedLease.ip,
          mac: normalizedLease.mac ?? null,
          duid: normalizedLease.duid ?? null,
          state: normalizedLease.state,
        };
      }
    } catch (error) {
      if (!isUnsupportedHookError(error)) throw error;
    }
  }
  return {
    source: list.source,
    reservations: list.reservations,
    hash: hashJson({ subnetId, reservations: normalized, lease }),
  };
}

async function computeConflicts(
  client: ReservationContext["client"],
  service: ToolService,
  subnet: { subnet: string },
  reservations: Record<string, unknown>[],
  record: Record<string, unknown>,
  exclude?: Record<string, unknown>,
): Promise<string[]> {
  const conflicts: string[] = [];
  const excludeKey = exclude !== undefined ? stableStringify(exclude) : undefined;
  const others = reservations.filter(
    (entry) => excludeKey === undefined || stableStringify(entry) !== excludeKey,
  );
  const ip = typeof record["ip-address"] === "string" ? record["ip-address"] : undefined;
  const mac =
    typeof record["hw-address"] === "string" ? normalizeMac(record["hw-address"]) : undefined;
  const hostname = typeof record.hostname === "string" ? record.hostname : undefined;
  const duid = typeof record.duid === "string" ? record.duid : undefined;

  if (ip === undefined) conflicts.push("reservation has no ip-address");
  else if (!ipInsideSubnet(subnet.subnet, ip)) {
    conflicts.push(`ip ${ip} is outside subnet ${subnet.subnet}`);
  }

  if (ip !== undefined && others.some((entry) => entry["ip-address"] === ip)) {
    conflicts.push(`duplicate reservation: ip ${ip} is already reserved in this subnet`);
  }
  if (
    mac !== undefined &&
    others.some(
      (entry) =>
        typeof entry["hw-address"] === "string" &&
        normalizeMac(entry["hw-address"]) === mac,
    )
  ) {
    conflicts.push(`duplicate reservation: mac ${mac} already has a reservation in this subnet`);
  }
  if (hostname !== undefined && others.some((entry) => entry.hostname === hostname)) {
    conflicts.push(`duplicate reservation: hostname ${hostname} is already reserved in this subnet`);
  }
  if (duid !== undefined && others.some((entry) => entry.duid === duid)) {
    conflicts.push(`duplicate reservation: duid ${duid} is already reserved in this subnet`);
  }

  if (ip !== undefined) {
    const command = service === "dhcp4" ? "lease4-get" : "lease6-get";
    try {
      const found = await findLeaseRecords(client, service, command, { "ip-address": ip });
      const lease = found.leases[0];
      if (lease !== undefined) {
        const leaseMac =
          typeof lease["hw-address"] === "string" ? normalizeMac(lease["hw-address"]) : undefined;
        const leaseDuid = typeof lease.duid === "string" ? lease.duid : undefined;
        const sameClient =
          (mac !== undefined && leaseMac === mac) ||
          (duid !== undefined && leaseDuid === duid) ||
          (hostname !== undefined && lease.hostname === hostname);
        const state = typeof lease.state === "number" ? lease.state : 0;
        if (!sameClient && state !== 2) {
          conflicts.push(
            `ip ${ip} is currently leased to another client${leaseMac ? ` (${leaseMac})` : ""}`,
          );
        }
      }
    } catch (error) {
      if (!isUnsupportedHookError(error)) throw error;
    }
  }
  return conflicts;
}

function buildDeleteArgs(
  subnetId: number,
  identify: Record<string, unknown>,
): Record<string, unknown> {
  const order = ["ip-address", "hw-address", "hostname", "duid"];
  for (const key of order) {
    if (identify[key] !== undefined) {
      return { "subnet-id": subnetId, [key]: identify[key] };
    }
  }
  throw new Error("identify needs at least one of ip, mac, hostname or duid");
}

function locateReservationArrays(
  doc: Record<string, unknown>,
  service: ToolService,
  subnetId: number,
): { subnetArray: Record<string, unknown>; topArray: Record<string, unknown>[] | undefined } {
  const daemon = daemonConfig(doc, service);
  const key = service === "dhcp4" ? "subnet4" : "subnet6";
  const subnets = asRecordArray(daemon[key]);
  const subnetRaw = subnets.find((entry) => Number(entry.id) === subnetId);
  if (subnetRaw === undefined) throw new Error(`subnet ${subnetId} not found in configuration`);
  if (!Array.isArray(subnetRaw.reservations)) subnetRaw.reservations = [];
  const topArray = Array.isArray(daemon.reservations)
    ? (daemon.reservations as Record<string, unknown>[])
    : undefined;
  return { subnetArray: subnetRaw, topArray };
}

function mutateConfigReservations(
  configDoc: Record<string, unknown>,
  service: ToolService,
  subnetId: number,
  action: "add" | "update" | "delete",
  target: Record<string, unknown> | undefined,
  record: Record<string, unknown> | undefined,
): { doc: Record<string, unknown>; location: string } {
  const doc = cloneJson(configDoc);
  const { subnetArray, topArray } = locateReservationArrays(doc, service, subnetId);
  const subnetReservations = subnetArray.reservations as Record<string, unknown>[];
  const topReservations = asRecordArray(topArray);
  const targetKey = target !== undefined ? stableStringify(target) : undefined;

  if (action === "add") {
    if (record === undefined) throw new Error("missing reservation record");
    subnetReservations.push(cloneJson(record));
    return { doc, location: `${service === "dhcp4" ? "Dhcp4.subnet4" : "Dhcp6.subnet6"}[id=${subnetId}].reservations` };
  }
  if (action === "update" && record === undefined) {
    throw new Error("missing updated reservation record");
  }
  const updatedRecord = record as Record<string, unknown>;

  const findIndex = (list: Record<string, unknown>[]): number =>
    targetKey === undefined
      ? -1
      : list.findIndex((entry) => stableStringify(entry) === targetKey);

  let index = findIndex(subnetReservations);
  if (index >= 0) {
    if (action === "update") subnetReservations[index] = cloneJson(updatedRecord);
    else subnetReservations.splice(index, 1);
    return { doc, location: `${service === "dhcp4" ? "Dhcp4.subnet4" : "Dhcp6.subnet6"}[id=${subnetId}].reservations` };
  }
  if (topArray !== undefined && topReservations.length > 0) {
    index = findIndex(topReservations);
    if (index >= 0) {
      if (action === "update") topReservations[index] = cloneJson(updatedRecord);
      else topReservations.splice(index, 1);
      return { doc, location: `${service === "dhcp4" ? "Dhcp4" : "Dhcp6"}.reservations` };
    }
  }
  throw new Error("reservation no longer exists in the configuration; run the dry run again");
}

interface ApplyReservationParams {
  toolName: string;
  action: "add" | "update" | "delete";
  serverName: string;
  service: ToolService;
  subnetId: number;
  desiredFields?: {
    ip?: string;
    mac?: string;
    hostname?: string;
    duid?: string;
    clientId?: string;
  };
  identifyInput?: { ip?: string; mac?: string; hostname?: string; duid?: string };
  dryRun: boolean;
  confirmToken?: string;
}

function summarizeOutcome(outcome: Awaited<ReturnType<typeof applyConfigWithRollback>>) {
  return {
    applied: outcome.applied,
    configTest: {
      ok: outcome.configTest.ok,
      result: outcome.configTest.result,
      ...(outcome.configTest.text !== undefined ? { text: outcome.configTest.text } : {}),
    },
    ...(outcome.verify !== undefined
      ? {
          verify: {
            statusOk: outcome.verify.statusOk,
            hashMatches: outcome.verify.hashMatches,
            ...(outcome.verify.error !== undefined ? { error: outcome.verify.error } : {}),
          },
        }
      : {}),
    ...(outcome.rolledBack !== undefined ? { rolledBack: outcome.rolledBack } : {}),
    ...(outcome.rollbackOk !== undefined ? { rollbackOk: outcome.rollbackOk } : {}),
    ...(outcome.persist !== undefined ? { persist: outcome.persist } : {}),
  };
}

async function handleReservationWrite(
  ctx: ToolContext,
  params: ApplyReservationParams,
): Promise<string> {
  const { toolName, action, serverName, service, subnetId } = params;
  const client = ctx.client(serverName);
  const configDoc = await fetchConfigArguments(client, service);
  const subnet = locateSubnet(ctx, serverName, service, subnetId, configDoc);

  const desired =
    action === "delete"
      ? undefined
      : buildRecord(subnetId, params.desiredFields ?? {});
  const identify =
    params.identifyInput !== undefined ? buildIdentify(params.identifyInput) : undefined;
  if (action !== "add" && (identify === undefined || Object.keys(identify).length === 0)) {
    throw new Error(`${action} needs an identify object with ip, mac, hostname or duid`);
  }
  if (action === "add" && desired !== undefined) {
    if (typeof desired["ip-address"] !== "string" || desired["ip-address"].length === 0) {
      throw new Error("reservation-add needs an ip address");
    }
    if (
      typeof desired["hw-address"] !== "string" &&
      typeof desired.duid !== "string" &&
      typeof desired["client-id"] !== "string"
    ) {
      throw new Error("reservation needs at least one client identifier: mac, duid or clientId");
    }
  }

  const snapshot = await takeStateSnapshot(
    client,
    service,
    subnetId,
    configDoc,
    typeof desired?.["ip-address"] === "string"
      ? desired["ip-address"]
      : typeof identify?.["ip-address"] === "string"
        ? identify["ip-address"]
        : undefined,
  );

  let target: Record<string, unknown> | undefined;
  if (action !== "add") {
    const matches = snapshot.reservations.filter((entry) =>
      matchesReservation(entry, identify as Record<string, unknown>),
    );
    if (matches.length === 0) {
      throw new Error(`reservation not found in subnet ${subnetId} for ${JSON.stringify(identify)}`);
    }
    if (matches.length > 1) {
      throw new Error(
        `multiple reservations match ${JSON.stringify(identify)}; use a more specific identifier`,
      );
    }
    target = matches[0] as Record<string, unknown>;
  }

  let record: Record<string, unknown> | undefined;
  if (action === "add") {
    record = desired;
  } else if (action === "update") {
    if (params.desiredFields === undefined || Object.keys(params.desiredFields).length === 0) {
      throw new Error("update needs at least one field to change (ip, mac, hostname, duid or clientId)");
    }
    const changed = buildRecord(subnetId, params.desiredFields);
    record = { ...cloneJson(target), ...changed };
    if (Object.keys(changed).length <= 1) {
      throw new Error("update does not change any reservation field");
    }
  }

  const canonicalIdentify = identify !== undefined ? identify : undefined;
  const tokenArgs = {
    action,
    subnetId,
    ...(record !== undefined ? { record } : {}),
    ...(canonicalIdentify !== undefined ? { identify: canonicalIdentify } : {}),
  };
  const argsHash = hashValue(tokenArgs);

  let conflicts: string[] = [];
  if (action !== "delete" && record !== undefined) {
    conflicts = await computeConflicts(
      client,
      service,
      { subnet: subnet.subnet },
      snapshot.reservations,
      record,
      action === "update" ? target : undefined,
    );
  }

  const path: "host_cmds" | "config" = snapshot.source;
  const commands: Array<Record<string, unknown>> =
    action === "delete"
      ? [
          {
            command: "reservation-del",
            arguments: buildDeleteArgs(subnetId, canonicalIdentify as Record<string, unknown>),
          },
        ]
      : [
          {
            command: action === "add" ? "reservation-add" : "reservation-update",
            arguments: { reservation: record },
          },
        ];
  const plannedPath = `${daemonKeyName(service)}.${service === "dhcp4" ? "subnet4" : "subnet6"}[id=${subnetId}].reservations`;
  if (path === "config") {
    commands.splice(0, commands.length,
      {
        command: "config-test",
        arguments: `<configuration with ${action} reservation at ${plannedPath}>`,
      },
      {
        command: "config-set",
        arguments: `<configuration with ${action} reservation at ${plannedPath}>`,
      },
      { command: "config-write", arguments: {} },
    );
  }

  if (params.dryRun) {
    const expiresAt = Date.now() + TOKEN_TTL_MS;
    const confirmToken = createConfirmToken(ctx.tokenSecret, {
      tool: toolName,
      server: serverName,
      service,
      action,
      argsHash,
      stateHash: snapshot.hash,
      expiresAt,
    });
    return compactJson({
      dryRun: true,
      server: serverName,
      service,
      tool: toolName,
      action,
      subnetId,
      path,
      planned: {
        ...(record !== undefined ? { reservation: record } : {}),
        ...(action === "delete" ? { identify: canonicalIdentify } : {}),
        ...(action === "update" ? { existing: normalizeReservation(target as Record<string, unknown>) } : {}),
      },
      conflicts,
      commands,
      confirmToken,
      expiresAt: new Date(expiresAt).toISOString(),
      note: "Call the same tool with dryRun:false and this confirmToken to apply. The token expires in 10 minutes and is rejected if the reservations or the lease for this IP changed.",
    });
  }

  if (params.confirmToken === undefined || params.confirmToken.length === 0) {
    throw new Error("confirmToken is required when dryRun is false; run the dry run first");
  }
  const verified = verifyConfirmToken(ctx.tokenSecret, params.confirmToken);
  if (!verified.ok) throw new Error(verified.error);
  const tokenRecord = verified.record;
  if (
    tokenRecord.tool !== toolName ||
    tokenRecord.server !== serverName ||
    tokenRecord.service !== service ||
    tokenRecord.action !== action ||
    tokenRecord.argsHash !== argsHash
  ) {
    throw new Error("confirmToken does not match this request; run the dry run again");
  }

  const freshSnapshot = await takeStateSnapshot(
    client,
    service,
    subnetId,
    configDoc,
    typeof desired?.["ip-address"] === "string"
      ? desired["ip-address"]
      : typeof identify?.["ip-address"] === "string"
        ? identify["ip-address"]
        : undefined,
  );
  if (freshSnapshot.hash !== tokenRecord.stateHash) {
    throw new Error("state changed since the dry run (reservations or lease changed); run the dry run again");
  }

  if (action !== "delete" && record !== undefined) {
    conflicts = await computeConflicts(
      client,
      service,
      { subnet: subnet.subnet },
      freshSnapshot.reservations,
      record,
      action === "update" ? target : undefined,
    );
  }
  if (conflicts.length > 0) {
    throw new Error(`cannot apply reservation: conflicts: ${conflicts.join("; ")}`);
  }

  let usedPath = path;
  let result: Record<string, unknown> = {};

  if (path === "host_cmds") {
    const commandName =
      action === "add" ? "reservation-add" : action === "update" ? "reservation-update" : "reservation-del";
    const commandArgs =
      action === "delete"
        ? buildDeleteArgs(subnetId, canonicalIdentify as Record<string, unknown>)
        : { reservation: record };
    try {
      const response = await client.command(service, commandName, commandArgs);
      result = { command: commandName, result: response.result, ...(response.text !== undefined ? { text: response.text } : {}) };
    } catch (error) {
      if (!isUnsupportedHookError(error)) throw error;
      usedPath = "config";
    }
  }

  let backupId: string | undefined;
  let configOutcome: ReturnType<typeof summarizeOutcome> | undefined;
  if (usedPath === "config") {
    const current = await fetchConfigArguments(client, service);
    const mutated = mutateConfigReservations(
      current,
      service,
      subnetId,
      action,
      target,
      record,
    );
    const backup = saveBackup(ctx.config, serverName, service, current);
    backupId = backup.id;
    const outcome = await applyConfigWithRollback(client, service, mutated.doc, {
      before: current,
      persist: true,
    });
    configOutcome = summarizeOutcome(outcome);
    ctx.audit.log({
      tool: toolName,
      server: serverName,
      service,
      args: tokenArgs,
      before: target ?? null,
      after: record ?? canonicalIdentify ?? null,
      result: { path: "config", backupId, outcome: configOutcome },
      applied: outcome.applied,
    });
    if (!outcome.applied) {
      throw new Error(outcome.error ?? "configuration change failed");
    }
    result = { command: "config-set", result: 0, backupId, verify: configOutcome };
  } else {
    ctx.audit.log({
      tool: toolName,
      server: serverName,
      service,
      args: tokenArgs,
      before: target ?? null,
      after: record ?? canonicalIdentify ?? null,
      result: { path: "host_cmds", ...result },
      applied: true,
    });
  }

  return compactJson({
    dryRun: false,
    applied: true,
    server: serverName,
    service,
    tool: toolName,
    action,
    subnetId,
    path: usedPath,
    ...(target !== undefined ? { before: normalizeReservation(target) } : { before: null }),
    ...(record !== undefined ? { after: normalizeReservation(record) } : { after: canonicalIdentify ?? null }),
    result,
    ...(backupId !== undefined ? { backupId } : {}),
  });
}

function daemonKeyName(service: ToolService): string {
  return service === "dhcp4" ? "Dhcp4" : "Dhcp6";
}

export function registerTools(server: McpServer, ctx: ToolContext): void {
  defineTool(server, ctx, {
    name: "kea_reservations_list",
    title: "List host reservations",
    description:
      "List host reservations of one subnet, paged with reservation-get-page when the host_cmds hook is loaded, otherwise from the subnet configuration (config-get).",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(1000)
        .optional()
        .describe("Maximum number of reservations to return (default 100, max 1000)."),
      raw: z.boolean().optional().describe("Include raw Kea reservation objects."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const client = ctx.client(serverName);
      const configDoc = await fetchConfigArguments(client, service);
      const subnet = locateSubnet(ctx, serverName, service, args.subnetId, configDoc);
      void subnet;
      const list = await listSubnetReservations(client, service, args.subnetId, configDoc);
      const limit = args.limit ?? 100;
      const selected = list.reservations.slice(0, limit);
      if (args.raw === true) {
        return compactJson({
          server: serverName,
          service,
          subnetId: args.subnetId,
          source: list.source,
          total: list.reservations.length,
          returned: selected.length,
          reservations: selected,
        });
      }
      return compactJson({
        server: serverName,
        service,
        subnetId: args.subnetId,
        source: list.source,
        total: list.reservations.length,
        returned: selected.length,
        reservations: selected.map((entry) => normalizeReservation(entry)),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_reservation_get",
    title: "Get a host reservation",
    description:
      "Look up a host reservation by ip, mac, hostname or duid. Optional subnetId limits the search to one subnet; otherwise all configured subnets are searched.",
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().optional().describe("Subnet id to search."),
      ip: z.string().min(1).optional(),
      mac: z.string().min(1).optional(),
      hostname: z.string().min(1).optional(),
      duid: z.string().min(1).optional(),
      raw: z.boolean().optional(),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      const service = serviceOf(args.service);
      const identify = buildIdentify({
        ...(args.ip !== undefined ? { ip: args.ip } : {}),
        ...(args.mac !== undefined ? { mac: args.mac } : {}),
        ...(args.hostname !== undefined ? { hostname: args.hostname } : {}),
        ...(args.duid !== undefined ? { duid: args.duid } : {}),
      });
      if (Object.keys(identify).length === 0) {
        throw new Error("provide at least one of ip, mac, hostname or duid");
      }
      const client = ctx.client(serverName);
      const configDoc = await fetchConfigArguments(client, service);
      const subnetIds =
        args.subnetId !== undefined
          ? [args.subnetId]
          : subnetConfigs(configDoc, service).map((entry) => entry.id);
      if (args.subnetId !== undefined) {
        locateSubnet(ctx, serverName, service, args.subnetId, configDoc);
      }
      const matches: Array<{ subnetId: number; reservation: Record<string, unknown> }> = [];
      for (const subnetId of subnetIds) {
        const list = await listSubnetReservations(client, service, subnetId, configDoc);
        for (const reservation of list.reservations) {
          if (matchesReservation(reservation, identify)) {
            matches.push({ subnetId, reservation });
          }
        }
      }
      return compactJson({
        server: serverName,
        service,
        query: {
          ...(args.subnetId !== undefined ? { subnetId: args.subnetId } : {}),
          ...Object.fromEntries(
            Object.entries(identify).map(([key, value]) => [
              key === "ip-address"
                ? "ip"
                : key === "hw-address"
                  ? "mac"
                  : key,
              value,
            ]),
          ),
        },
        count: matches.length,
        reservations: matches.map((entry) => ({
          subnetId: entry.subnetId,
          ...(args.raw === true
            ? { raw: entry.reservation }
            : normalizeReservation(entry.reservation)),
        })),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_reservation_add",
    title: "Add a host reservation",
    description:
      "Plan or apply a new host reservation. Dry run by default: checks conflicts, shows the Kea command and returns a confirmToken. Set dryRun:false and pass the confirmToken to apply. Uses reservation-add with host_cmds, otherwise config-test -> config-set -> config-write.",
    write: true,
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      ip: z.string().min(1).describe("Reserved IP address."),
      mac: z.string().min(1).optional().describe("Client MAC (hw-address)."),
      hostname: z.string().min(1).optional().describe("Hostname."),
      duid: z.string().min(1).optional().describe("DHCPv6 DUID."),
      clientId: z.string().min(1).optional().describe("DHCPv4 client-id."),
      dryRun: z.boolean().optional().describe("Default true. Set false with confirmToken to apply."),
      confirmToken: z.string().min(1).optional().describe("Token from the dry run."),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      return handleReservationWrite(ctx, {
        toolName: "kea_reservation_add",
        action: "add",
        serverName,
        service: serviceOf(args.service),
        subnetId: args.subnetId,
        desiredFields: {
          ip: args.ip,
          ...(args.mac !== undefined ? { mac: args.mac } : {}),
          ...(args.hostname !== undefined ? { hostname: args.hostname } : {}),
          ...(args.duid !== undefined ? { duid: args.duid } : {}),
          ...(args.clientId !== undefined ? { clientId: args.clientId } : {}),
        },
        dryRun: args.dryRun ?? true,
        ...(args.confirmToken !== undefined ? { confirmToken: args.confirmToken } : {}),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_reservation_update",
    title: "Update a host reservation",
    description:
      "Plan or apply an update to an existing host reservation. Identify it with ip, mac, hostname or duid and pass changes. Dry run by default; set dryRun:false with confirmToken to apply.",
    write: true,
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      identify: identifySchema.describe("Fields that identify the existing reservation."),
      changes: z
        .object({
          ip: z.string().min(1).optional(),
          mac: z.string().min(1).optional(),
          hostname: z.string().min(1).optional(),
          duid: z.string().min(1).optional(),
          clientId: z.string().min(1).optional(),
        })
        .strict(),
      dryRun: z.boolean().optional().describe("Default true. Set false with confirmToken to apply."),
      confirmToken: z.string().min(1).optional(),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      return handleReservationWrite(ctx, {
        toolName: "kea_reservation_update",
        action: "update",
        serverName,
        service: serviceOf(args.service),
        subnetId: args.subnetId,
        desiredFields: {
          ...(args.changes.ip !== undefined ? { ip: args.changes.ip } : {}),
          ...(args.changes.mac !== undefined ? { mac: args.changes.mac } : {}),
          ...(args.changes.hostname !== undefined ? { hostname: args.changes.hostname } : {}),
          ...(args.changes.duid !== undefined ? { duid: args.changes.duid } : {}),
          ...(args.changes.clientId !== undefined ? { clientId: args.changes.clientId } : {}),
        },
        identifyInput: args.identify,
        dryRun: args.dryRun ?? true,
        ...(args.confirmToken !== undefined ? { confirmToken: args.confirmToken } : {}),
      });
    },
  });

  defineTool(server, ctx, {
    name: "kea_reservation_delete",
    title: "Delete a host reservation",
    description:
      "Plan or apply the deletion of a host reservation. Identify it with ip, mac, hostname or duid. Dry run by default; set dryRun:false with confirmToken to apply.",
    write: true,
    inputSchema: {
      server: serverSchema,
      service: serviceSchema,
      subnetId: z.number().int().nonnegative().describe("Subnet id."),
      identify: identifySchema.describe("Fields that identify the reservation to delete."),
      dryRun: z.boolean().optional().describe("Default true. Set false with confirmToken to apply."),
      confirmToken: z.string().min(1).optional(),
    },
    handler: async (args) => {
      const serverName = resolveServerName(ctx.config, args.server);
      return handleReservationWrite(ctx, {
        toolName: "kea_reservation_delete",
        action: "delete",
        serverName,
        service: serviceOf(args.service),
        subnetId: args.subnetId,
        identifyInput: args.identify,
        dryRun: args.dryRun ?? true,
        ...(args.confirmToken !== undefined ? { confirmToken: args.confirmToken } : {}),
      });
    },
  });
}

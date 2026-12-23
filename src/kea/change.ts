import { cloneJson } from "./json.js";
import { cidrsOverlap, parsePoolRange, poolAddressCount } from "./net.js";
import { allSubnets, daemonConfig, type NormalizedLease, type ToolService } from "./data.js";

export const OPTION_NAMES = [
  "routers",
  "domain-name-servers",
  "domain-name",
  "ntp-servers",
] as const;

export type OptionName = (typeof OPTION_NAMES)[number];

export interface AddSubnetOp {
  type: "add_subnet";
  id?: number;
  subnet: string;
  pools?: string[];
  options?: Partial<Record<OptionName, string>>;
}

export interface EditPoolOp {
  type: "edit_pool";
  subnetId: number;
  pools: string[];
}

export interface SetOptionOp {
  type: "set_option";
  subnetId?: number;
  name: OptionName;
  value: string;
}

export interface SetLifetimeOp {
  type: "set_lifetime";
  subnetId?: number;
  lifetime: number;
}

export type HighLevelOp = AddSubnetOp | EditPoolOp | SetOptionOp | SetLifetimeOp;

function subnetArrayKey(service: ToolService): "subnet4" | "subnet6" {
  return service === "dhcp4" ? "subnet4" : "subnet6";
}

function asObjectArray(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function setOptionData(
  container: Record<string, unknown>,
  name: string,
  value: string,
): void {
  const optionData = asObjectArray(container["option-data"]).map((entry) => ({ ...entry }));
  const existing = optionData.find((entry) => entry.name === name);
  if (existing !== undefined) existing.data = value;
  else optionData.push({ name, data: value });
  container["option-data"] = optionData;
}

function findSubnetRaw(
  doc: Record<string, unknown>,
  service: ToolService,
  subnetId: number,
): Record<string, unknown> {
  const daemon = daemonConfig(doc, service);
  const subnets = allSubnets(daemon, service);
  const match = subnets.find((entry) => Number(entry.id) === subnetId);
  if (match === undefined) {
    throw new Error(`subnet ${subnetId} not found in ${service} configuration`);
  }
  return match;
}

/**
 * Sets valid-lifetime on a daemon or subnet object and keeps min-/max-valid-lifetime
 * consistent: equal bounds both follow the new value, otherwise only a violated bound widens.
 */
function setLifetime(target: Record<string, unknown>, lifetime: number): void {
  target["valid-lifetime"] = lifetime;
  const min = target["min-valid-lifetime"];
  const max = target["max-valid-lifetime"];
  if (typeof min === "number" && typeof max === "number" && min === max) {
    target["min-valid-lifetime"] = lifetime;
    target["max-valid-lifetime"] = lifetime;
    return;
  }
  if (typeof min === "number" && lifetime < min) target["min-valid-lifetime"] = lifetime;
  if (typeof max === "number" && lifetime > max) target["max-valid-lifetime"] = lifetime;
}

/** Applies high-level configuration operations to a cloned configuration document. */
export function applyHighLevelOps(
  document: Record<string, unknown>,
  service: ToolService,
  ops: HighLevelOp[],
): Record<string, unknown> {
  const doc = cloneJson(document);
  const daemon = daemonConfig(doc, service);
  const key = subnetArrayKey(service);

  for (const [index, op] of ops.entries()) {
    switch (op.type) {
      case "add_subnet": {
        const subnets = asObjectArray(daemon[key]);
        const existingIds = allSubnets(daemon, service).map((entry) => Number(entry.id));
        let id = op.id;
        if (id === undefined) {
          id = existingIds.length === 0 ? 1 : Math.max(...existingIds.filter(Number.isFinite)) + 1;
        } else if (existingIds.includes(id)) {
          throw new Error(`op ${index} (add_subnet): subnet id ${id} already exists`);
        }
        if (!/^[^/\s]+\/\d+$/.test(op.subnet)) {
          throw new Error(`op ${index} (add_subnet): subnet "${op.subnet}" must be in CIDR notation`);
        }
        const subnet: Record<string, unknown> = {
          id,
          subnet: op.subnet,
          pools: (op.pools ?? []).map((pool) => ({ pool })),
        };
        if (op.options !== undefined) {
          for (const [name, value] of Object.entries(op.options)) {
            if (value !== undefined) setOptionData(subnet, name, value);
          }
        }
        subnets.push(subnet);
        daemon[key] = subnets;
        break;
      }
      case "edit_pool": {
        const subnet = findSubnetRaw(doc, service, op.subnetId);
        subnet.pools = op.pools.map((pool) => ({ pool }));
        break;
      }
      case "set_option": {
        const optionName = op.name;
        if (!OPTION_NAMES.includes(optionName)) {
          throw new Error(`op ${index} (set_option): unsupported option "${String(optionName)}"`);
        }
        if (op.subnetId === undefined) {
          setOptionData(daemon, optionName, op.value);
        } else {
          setOptionData(findSubnetRaw(doc, service, op.subnetId), optionName, op.value);
        }
        break;
      }
      case "set_lifetime": {
        if (!Number.isInteger(op.lifetime) || op.lifetime < 1) {
          throw new Error(`op ${index} (set_lifetime): lifetime must be a positive integer`);
        }
        if (op.subnetId !== undefined) {
          setLifetime(findSubnetRaw(doc, service, op.subnetId), op.lifetime);
        } else {
          const previous = daemon["valid-lifetime"];
          setLifetime(daemon, op.lifetime);
          // Kea expands the inherited value into every subnet, so subnets that still carry
          // the old global value follow it; subnets with their own value stay.
          if (typeof previous === "number") {
            for (const subnet of allSubnets(daemon, service)) {
              if (subnet["valid-lifetime"] === previous) setLifetime(subnet, op.lifetime);
            }
          }
        }
        break;
      }
    }
  }
  return doc;
}

interface SubnetSummary {
  id: number;
  subnet: string;
  pools: string[];
  raw: Record<string, unknown>;
}

function summarizeSubnets(
  doc: Record<string, unknown>,
  service: ToolService,
): SubnetSummary[] {
  const daemon = daemonConfig(doc, service);
  return allSubnets(daemon, service).map((raw) => ({
    id: Number(raw.id),
    subnet: typeof raw.subnet === "string" ? raw.subnet : "",
    pools: asObjectArray(raw.pools)
      .map((entry) => entry.pool)
      .filter((pool): pool is string => typeof pool === "string"),
    raw,
  }));
}

function leaseInPools(ip: string, pools: string[]): boolean {
  for (const pool of pools) {
    const range = parsePoolRange(pool);
    if (range === null) continue;
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) continue;
    const value = ((parts[0] as number) * 256 ** 3) + ((parts[1] as number) * 256 ** 2) + ((parts[2] as number) * 256) + (parts[3] as number);
    if (value >= range.start && value <= range.end) return true;
  }
  return false;
}

/** Heuristic risk notes for a planned configuration change. */
export function analyzeRisks(
  beforeDoc: Record<string, unknown>,
  afterDoc: Record<string, unknown>,
  service: ToolService,
  leases?: NormalizedLease[],
): string[] {
  const risks: string[] = [];
  const before = summarizeSubnets(beforeDoc, service);
  const after = summarizeSubnets(afterDoc, service);
  const beforeById = new Map(before.map((subnet) => [subnet.id, subnet]));
  const afterById = new Map(after.map((subnet) => [subnet.id, subnet]));
  const activeLeases = (leases ?? []).filter(
    (lease) => lease.state === "default" || lease.state === "declined",
  );

  for (const oldSubnet of before) {
    const newSubnet = afterById.get(oldSubnet.id);
    if (newSubnet === undefined) {
      const affected = activeLeases.filter((lease) => lease.subnetId === oldSubnet.id);
      if (affected.length > 0) {
        risks.push(
          `removing subnet ${oldSubnet.id} (${oldSubnet.subnet}) while ${affected.length} active lease(s) exist`,
        );
      }
      continue;
    }
    if (oldSubnet.subnet !== newSubnet.subnet) {
      risks.push(
        `subnet ${oldSubnet.id} prefix changes from ${oldSubnet.subnet} to ${newSubnet.subnet}`,
      );
    }
    const oldPoolsKey = [...oldSubnet.pools].sort().join(",");
    const newPoolsKey = [...newSubnet.pools].sort().join(",");
    if (oldPoolsKey !== newPoolsKey) {
      const affected = activeLeases.filter(
        (lease) => lease.subnetId === oldSubnet.id && !leaseInPools(lease.ip, newSubnet.pools),
      );
      if (affected.length > 0) {
        risks.push(
          `pool change in subnet ${oldSubnet.id} leaves ${affected.length} active lease(s) outside the new pools (${affected
            .slice(0, 5)
            .map((lease) => lease.ip)
            .join(", ")}${affected.length > 5 ? ", ..." : ""})`,
        );
      }
      const activeCount = activeLeases.filter((lease) => lease.subnetId === oldSubnet.id).length;
      const capacity = poolAddressCount(newSubnet.pools);
      if (service === "dhcp4" && capacity > 0 && activeCount > capacity) {
        risks.push(
          `pool change shrinks subnet ${oldSubnet.id} to ${capacity} address(es) below ${activeCount} active lease(s)`,
        );
      }
    }
  }

  for (const newSubnet of after) {
    const oldSubnet = beforeById.get(newSubnet.id);
    if (oldSubnet === undefined) {
      const samePrefix = before.find((entry) => entry.subnet === newSubnet.subnet);
      if (samePrefix !== undefined) {
        risks.push(
          `subnet ${newSubnet.subnet} changes id from ${samePrefix.id} to ${newSubnet.id}; leases are tied to subnet ids`,
        );
      }
    } else if (oldSubnet.subnet !== newSubnet.subnet) {
      const samePrefix = before.find((entry) => entry.subnet === newSubnet.subnet);
      if (samePrefix !== undefined && samePrefix.id !== newSubnet.id) {
        risks.push(
          `subnet ${newSubnet.subnet} points to a different id (${samePrefix.id} -> ${newSubnet.id})`,
        );
      }
    }
  }

  const oldLifetime = daemonConfig(beforeDoc, service)["valid-lifetime"];
  const newLifetime = daemonConfig(afterDoc, service)["valid-lifetime"];
  if (typeof newLifetime === "number" && oldLifetime !== newLifetime) {
    for (const subnet of after) {
      const own = subnet.raw["valid-lifetime"];
      if (typeof own === "number" && own !== newLifetime) {
        risks.push(
          `subnet ${subnet.id} keeps its own valid-lifetime ${own} (global valid-lifetime is ${newLifetime})`,
        );
      }
    }
  }

  for (let i = 0; i < after.length; i += 1) {
    for (let j = i + 1; j < after.length; j += 1) {
      const a = after[i] as SubnetSummary;
      const b = after[j] as SubnetSummary;
      if (service === "dhcp4" && cidrsOverlap(a.subnet, b.subnet)) {
        risks.push(`subnets ${a.id} (${a.subnet}) and ${b.id} (${b.subnet}) overlap`);
      }
    }
  }

  return risks;
}

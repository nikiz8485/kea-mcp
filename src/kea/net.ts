export interface Ipv4Range {
  start: number;
  end: number;
}

export function parseIpv4(ip: string): number | null {
  const parts = ip.trim().split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value;
}

export function formatIpv4(value: number): string {
  const a = Math.floor(value / 16777216) % 256;
  const b = Math.floor(value / 65536) % 256;
  const c = Math.floor(value / 256) % 256;
  const d = value % 256;
  return `${a}.${b}.${c}.${d}`;
}

export function cidrRange(cidr: string): Ipv4Range | null {
  if (!cidr.includes(":")) {
    const [ipPart, prefixPart] = cidr.split("/");
    if (ipPart === undefined || prefixPart === undefined) return null;
    if (!/^(0|[1-9]\d?)$/.test(prefixPart)) return null;
    const prefix = Number(prefixPart);
    if (prefix < 0 || prefix > 32) return null;
    const ip = parseIpv4(ipPart);
    if (ip === null) return null;
    const size = 2 ** (32 - prefix);
    const start = Math.floor(ip / size) * size;
    return { start, end: start + size - 1 };
  }
  return null;
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const range = cidrRange(cidr);
  const value = parseIpv4(ip);
  if (range === null || value === null) return false;
  return value >= range.start && value <= range.end;
}

export interface PoolRange extends Ipv4Range {
  pool: string;
}

/** Parses an IPv4 pool ("a - b", a CIDR prefix, or a single address). */
export function parsePoolRange(pool: string): PoolRange | null {
  const trimmed = pool.trim();
  if (trimmed.includes("-") && !trimmed.includes(":")) {
    const [startPart, endPart] = trimmed.split("-").map((part) => part.trim());
    if (startPart === undefined || endPart === undefined) return null;
    const start = parseIpv4(startPart);
    const end = parseIpv4(endPart);
    if (start === null || end === null || end < start) return null;
    return { start, end, pool: trimmed };
  }
  if (trimmed.includes("/") && !trimmed.includes(":")) {
    const range = cidrRange(trimmed);
    if (range === null) return null;
    return { ...range, pool: trimmed };
  }
  const single = parseIpv4(trimmed);
  if (single === null) return null;
  return { start: single, end: single, pool: trimmed };
}

export function poolAddressCount(pools: string[]): number {
  let total = 0;
  for (const pool of pools) {
    const range = parsePoolRange(pool);
    if (range !== null) total += range.end - range.start + 1;
  }
  return total;
}

/** True when two IPv4 CIDRs overlap. IPv6 or invalid CIDRs return false. */
export function cidrsOverlap(a: string, b: string): boolean {
  const ra = cidrRange(a);
  const rb = cidrRange(b);
  if (ra === null || rb === null) return false;
  return ra.start <= rb.end && rb.start <= ra.end;
}

export function normalizeMac(mac: string): string {
  return mac.trim().toLowerCase();
}

export function isIpv4(ip: string): boolean {
  return parseIpv4(ip) !== null;
}

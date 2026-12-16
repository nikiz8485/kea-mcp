import { createHmac, timingSafeEqual } from "node:crypto";
import { sha256Hex, stableStringify } from "./kea/json.js";

export interface TokenRecord {
  tool: string;
  server: string;
  service: string;
  action: string;
  argsHash: string;
  stateHash: string;
  expiresAt: number;
}

export const TOKEN_TTL_MS = 10 * 60 * 1000;

export function hashValue(value: unknown): string {
  return sha256Hex(stableStringify(value));
}

function sign(secret: Buffer, payload: string): string {
  return createHmac("sha256", secret).update(payload).digest("hex");
}

export function createConfirmToken(secret: Buffer, record: TokenRecord): string {
  const payload = Buffer.from(JSON.stringify(record), "utf8").toString("base64url");
  return `${payload}.${sign(secret, payload)}`;
}

export type VerifyTokenResult =
  | { ok: true; record: TokenRecord }
  | { ok: false; error: string };

export function verifyConfirmToken(
  secret: Buffer,
  token: string,
  now: number = Date.now(),
): VerifyTokenResult {
  const dot = token.indexOf(".");
  if (dot <= 0 || dot === token.length - 1) {
    return { ok: false, error: "confirmToken is malformed; run the dry run again" };
  }
  const payload = token.slice(0, dot);
  const provided = token.slice(dot + 1);
  const expected = sign(secret, payload);
  const providedBuffer = Buffer.from(provided, "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return { ok: false, error: "confirmToken signature is invalid; run the dry run again" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "confirmToken payload is invalid; run the dry run again" };
  }
  if (parsed === null || typeof parsed !== "object") {
    return { ok: false, error: "confirmToken payload is invalid; run the dry run again" };
  }
  const record = parsed as Partial<TokenRecord>;
  if (
    typeof record.tool !== "string" ||
    typeof record.server !== "string" ||
    typeof record.service !== "string" ||
    typeof record.action !== "string" ||
    typeof record.argsHash !== "string" ||
    typeof record.stateHash !== "string" ||
    typeof record.expiresAt !== "number"
  ) {
    return { ok: false, error: "confirmToken payload is incomplete; run the dry run again" };
  }
  if (record.expiresAt <= now) {
    return { ok: false, error: "confirmToken has expired; run the dry run again" };
  }
  return { ok: true, record: record as TokenRecord };
}

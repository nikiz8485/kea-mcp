const SECRET_KEY_PATTERN = /password|secret|token|key/i;

export const REDACTED = "[REDACTED]";

/** Returns true when a key name looks like it holds a secret value. */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

/** Deep-clones a JSON-like value and replaces secret values with a marker. */
export function redactSecrets<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item)) as T;
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = isSecretKey(key) ? REDACTED : redactSecrets(entry);
    }
    return out as T;
  }
  return value;
}

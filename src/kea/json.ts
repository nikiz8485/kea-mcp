import { createHash } from "node:crypto";

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export function hashJson(value: unknown): string {
  return sha256Hex(stableStringify(value));
}

export function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export function escapePointerToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

export function unescapePointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

/** Parses an RFC 6901 JSON Pointer. The empty string points to the root. */
export function parsePointer(pointer: string): string[] {
  if (pointer === "") return [];
  if (!pointer.startsWith("/")) {
    throw new Error(`invalid JSON Pointer "${pointer}": must be empty or start with "/"`);
  }
  return pointer.slice(1).split("/").map(unescapePointerToken);
}

export type JsonPatchOp =
  | { op: "add"; path: string; value: unknown }
  | { op: "remove"; path: string }
  | { op: "replace"; path: string; value: unknown }
  | { op: "move"; from: string; path: string }
  | { op: "copy"; from: string; path: string }
  | { op: "test"; path: string; value: unknown };

function deepEqual(a: unknown, b: unknown): boolean {
  return stableStringify(a) === stableStringify(b);
}

function readPointer(doc: unknown, tokens: string[], pointer: string): unknown {
  let current: unknown = doc;
  for (const token of tokens) {
    if (Array.isArray(current)) {
      if (!/^(0|[1-9]\d*)$/.test(token)) {
        throw new Error(`invalid array index "${token}" in path "${pointer}"`);
      }
      const index = Number(token);
      if (index >= current.length) {
        throw new Error(`array index ${index} out of bounds in path "${pointer}"`);
      }
      current = current[index];
    } else if (current !== null && typeof current === "object") {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, token)) {
        throw new Error(`path "${pointer}" does not exist`);
      }
      current = record[token];
    } else {
      throw new Error(`path "${pointer}" does not exist`);
    }
  }
  return current;
}

function addAt(doc: unknown, tokens: string[], value: unknown, pointer: string): void {
  if (tokens.length === 0) {
    throw new Error("cannot add at the root path");
  }
  const parentTokens = tokens.slice(0, -1);
  const last = tokens[tokens.length - 1] as string;
  const parent = readPointer(doc, parentTokens, pointer);
  if (Array.isArray(parent)) {
    if (last === "-") {
      parent.push(cloneJson(value));
      return;
    }
    if (!/^(0|[1-9]\d*)$/.test(last)) {
      throw new Error(`invalid array index "${last}" in path "${pointer}"`);
    }
    const index = Number(last);
    if (index > parent.length) {
      throw new Error(`array index ${index} out of bounds in path "${pointer}"`);
    }
    parent.splice(index, 0, cloneJson(value));
    return;
  }
  if (parent !== null && typeof parent === "object") {
    (parent as Record<string, unknown>)[last] = cloneJson(value);
    return;
  }
  throw new Error(`parent of path "${pointer}" is not an object or array`);
}

function removeAt(doc: unknown, tokens: string[], pointer: string): unknown {
  if (tokens.length === 0) {
    throw new Error("cannot remove the root path");
  }
  const parentTokens = tokens.slice(0, -1);
  const last = tokens[tokens.length - 1] as string;
  const parent = readPointer(doc, parentTokens, pointer);
  if (Array.isArray(parent)) {
    if (!/^(0|[1-9]\d*)$/.test(last)) {
      throw new Error(`invalid array index "${last}" in path "${pointer}"`);
    }
    const index = Number(last);
    if (index >= parent.length) {
      throw new Error(`array index ${index} out of bounds in path "${pointer}"`);
    }
    return parent.splice(index, 1)[0];
  }
  if (parent !== null && typeof parent === "object") {
    const record = parent as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, last)) {
      throw new Error(`path "${pointer}" does not exist`);
    }
    const old = record[last];
    delete record[last];
    return old;
  }
  throw new Error(`parent of path "${pointer}" is not an object or array`);
}

function replaceAt(doc: unknown, tokens: string[], value: unknown, pointer: string): void {
  if (tokens.length === 0) {
    throw new Error("cannot replace the root with a JSON Patch operation");
  }
  const parentTokens = tokens.slice(0, -1);
  const last = tokens[tokens.length - 1] as string;
  const parent = readPointer(doc, parentTokens, pointer);
  if (Array.isArray(parent)) {
    if (!/^(0|[1-9]\d*)$/.test(last)) {
      throw new Error(`invalid array index "${last}" in path "${pointer}"`);
    }
    const index = Number(last);
    if (index >= parent.length) {
      throw new Error(`array index ${index} out of bounds in path "${pointer}"`);
    }
    parent[index] = cloneJson(value);
    return;
  }
  if (parent !== null && typeof parent === "object") {
    const record = parent as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(record, last)) {
      throw new Error(`path "${pointer}" does not exist`);
    }
    record[last] = cloneJson(value);
    return;
  }
  throw new Error(`parent of path "${pointer}" is not an object or array`);
}

function validatePatchOp(raw: unknown, index: number): JsonPatchOp {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`patch op ${index}: must be an object`);
  }
  const op = raw as Record<string, unknown>;
  if (typeof op.op !== "string") {
    throw new Error(`patch op ${index}: missing string "op"`);
  }
  if (typeof op.path !== "string") {
    throw new Error(`patch op ${index}: missing string "path"`);
  }
  switch (op.op) {
    case "add":
    case "replace":
    case "test":
      if (!("value" in op)) {
        throw new Error(`patch op ${index} (${op.op}): missing "value"`);
      }
      return { op: op.op, path: op.path, value: op.value } as JsonPatchOp;
    case "remove":
      return { op: "remove", path: op.path };
    case "move":
    case "copy":
      if (typeof op.from !== "string") {
        throw new Error(`patch op ${index} (${op.op}): missing string "from"`);
      }
      return { op: op.op, from: op.from, path: op.path } as JsonPatchOp;
    default:
      throw new Error(`patch op ${index}: unsupported op "${op.op}"`);
  }
}

/** Applies an RFC 6902 JSON Patch without external dependencies. Returns a new document. */
export function applyJsonPatch(document: unknown, rawOps: unknown): unknown {
  if (!Array.isArray(rawOps)) {
    throw new Error("patch must be an array of JSON Patch operations");
  }
  let doc: unknown = cloneJson(document);
  rawOps.forEach((rawOp, index) => {
    const op = validatePatchOp(rawOp, index);
    const tokens = parsePointer(op.path);
    switch (op.op) {
      case "add":
        if (tokens.length === 0) {
          doc = cloneJson(op.value);
        } else {
          addAt(doc, tokens, op.value, op.path);
        }
        break;
      case "remove":
        removeAt(doc, tokens, op.path);
        break;
      case "replace":
        if (tokens.length === 0) {
          doc = cloneJson(op.value);
        } else {
          replaceAt(doc, tokens, op.value, op.path);
        }
        break;
      case "move": {
        const fromTokens = parsePointer(op.from);
        if (op.from === op.path) break;
        if (op.path.startsWith(`${op.from}/`)) {
          throw new Error(`patch op ${index}: cannot move "${op.from}" into its own child`);
        }
        const value = removeAt(doc, fromTokens, op.from);
        if (tokens.length === 0) {
          doc = value;
        } else {
          addAt(doc, tokens, value, op.path);
        }
        break;
      }
      case "copy": {
        const value = readPointer(doc, parsePointer(op.from), op.from);
        if (tokens.length === 0) {
          doc = cloneJson(value);
        } else {
          addAt(doc, tokens, value, op.path);
        }
        break;
      }
      case "test": {
        const actual = readPointer(doc, tokens, op.path);
        if (!deepEqual(actual, op.value)) {
          throw new Error(`patch op ${index} (test): value at "${op.path}" does not match`);
        }
        break;
      }
    }
  });
  return doc;
}

/** Produces readable single-line diff entries between two JSON documents. */
export function diffJson(before: unknown, after: unknown): string[] {
  const lines: string[] = [];
  const walk = (path: string, a: unknown, b: unknown): void => {
    if (stableStringify(a) === stableStringify(b)) return;
    if (Array.isArray(a) && Array.isArray(b)) {
      const max = Math.max(a.length, b.length);
      for (let i = 0; i < max; i += 1) {
        const child = `${path}/${i}`;
        if (i >= a.length) lines.push(`+ ${child}: ${JSON.stringify(b[i])}`);
        else if (i >= b.length) lines.push(`- ${child}: ${JSON.stringify(a[i])}`);
        else walk(child, a[i], b[i]);
      }
      return;
    }
    const aObj = a !== null && typeof a === "object" && !Array.isArray(a);
    const bObj = b !== null && typeof b === "object" && !Array.isArray(b);
    if (aObj && bObj) {
      const ar = a as Record<string, unknown>;
      const br = b as Record<string, unknown>;
      const keys = [...new Set([...Object.keys(ar), ...Object.keys(br)])].sort();
      for (const key of keys) {
        const child = `${path}/${escapePointerToken(key)}`;
        if (!(key in ar)) lines.push(`+ ${child}: ${JSON.stringify(br[key])}`);
        else if (!(key in br)) lines.push(`- ${child}: ${JSON.stringify(ar[key])}`);
        else walk(child, ar[key], br[key]);
      }
      return;
    }
    lines.push(`~ ${path || "/"}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
  };
  if (lines.length === 0) walk("", before, after);
  return lines;
}

/**
 * Canonical serialisation and hashing.
 *
 * `canonicalJson` emits JSON with object keys sorted lexicographically and no
 * insignificant whitespace. For the value domain used here (strings, numbers,
 * booleans, null, arrays, plain objects) this coincides with RFC 8785 (JCS)
 * output. It is used to derive deterministic identifiers and to verify the
 * fixture commit hash, so two inputs that differ only in key order serialise
 * identically. Array order is preserved by this function; callers that want
 * order-insensitivity sort before serialising.
 */
import { createHash } from 'node:crypto';

export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('canonicalJson: non-finite number');
      return JSON.stringify(value);
    case 'boolean':
      return value ? 'true' : 'false';
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
      }
      const obj = value as Record<string, unknown>;
      const keys = Object.keys(obj)
        .filter((k) => obj[k] !== undefined)
        .sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
    }
    default:
      throw new TypeError(`canonicalJson: unsupported value of type ${typeof value}`);
  }
}

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Deterministic identifier for a canonical body: `prefix:` + 16 hex chars of SHA-256. */
export function derivedId(prefix: string, body: unknown): string {
  return `${prefix}:${sha256Hex(canonicalJson(body)).slice(0, 16)}`;
}

/**
 * Recursively freeze a plain value. Returns the same reference, typed as
 * deeply readonly. Only plain objects and arrays are traversed.
 */
export function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value as DeepReadonly<T>;
}

export type DeepReadonly<T> = T extends (infer U)[]
  ? readonly DeepReadonly<U>[]
  : T extends object
    ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
    : T;

/** Stable string comparison for sorting identifiers. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort(compareStrings);
}

import { createHash } from "node:crypto";

const normalize = (value: unknown): unknown => {
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : normalize(item)));
  }
  if (typeof value === "object") {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      const item = source[key];
      if (item !== undefined) result[key] = normalize(item);
    }
    return result;
  }
  if (typeof value === "bigint") return value.toString();
  return value;
};

/** Deterministic JSON for hashing: sorted object keys, ISO dates, undefined fields omitted. */
export function canonicalSupplierEffectJson(value: unknown): string {
  return JSON.stringify(normalize(value));
}

/** A plain JSON snapshot, matching what a `jsonb` column returns on a later read. */
export function jsonSafe(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

export function supplierEffectRequestHash(value: unknown): string {
  return createHash("sha256").update(canonicalSupplierEffectJson(value)).digest("hex");
}

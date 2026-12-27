import { createHash } from "node:crypto";

export type SupplierCredentialKeyring = {
  keys: Map<string, Buffer>;
  activeKeyId: string;
  source: "env" | "development-fallback";
};

const KEY_ID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
/** Standard base64 encoding of exactly 32 bytes (AES-256 key material). */
const BASE64_32_BYTES_PATTERN = /^[A-Za-z0-9+/]{43}=$/;
const DEV_FALLBACK_KEY_ID = "dev-local-key";

/**
 * Parses `SUPPLIER_CREDENTIAL_KEYS` (a JSON map of key id to base64 32-byte key) and
 * `SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID`. Error messages name the setting that is wrong and never
 * echo key material.
 */
export function parseSupplierCredentialKeyring(input: {
  raw: unknown;
  activeKeyId: unknown;
  nodeEnv: string;
}): SupplierCredentialKeyring {
  const isProduction = input.nodeEnv === "production";
  const raw = input.raw;
  const activeRaw = input.activeKeyId;
  const hasRaw = raw !== undefined && raw !== null && String(raw).trim() !== "";
  const hasActive =
    activeRaw !== undefined && activeRaw !== null && String(activeRaw).trim() !== "";

  if (!hasRaw) {
    if (isProduction) {
      throw new Error(
        "Missing required environment variable: SUPPLIER_CREDENTIAL_KEYS. Provide a JSON map of " +
          "key id to base64 32-byte key.",
      );
    }
    if (hasActive) {
      throw new Error(
        "Invalid SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID: SUPPLIER_CREDENTIAL_KEYS is not set.",
      );
    }
    const fallback = createHash("sha256")
      .update("hotel-booking-development-supplier-credential-key")
      .digest();
    return {
      keys: new Map([[DEV_FALLBACK_KEY_ID, fallback]]),
      activeKeyId: DEV_FALLBACK_KEY_ID,
      source: "development-fallback",
    };
  }

  if (typeof raw !== "string") {
    throw new Error(
      "Invalid SUPPLIER_CREDENTIAL_KEYS: must be a JSON object mapping key ids to base64 keys.",
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      "Invalid SUPPLIER_CREDENTIAL_KEYS: must be valid JSON mapping key ids to base64 keys.",
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(
      "Invalid SUPPLIER_CREDENTIAL_KEYS: must be a JSON object mapping key ids to base64 keys.",
    );
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) {
    throw new Error("Invalid SUPPLIER_CREDENTIAL_KEYS: at least one key id is required.");
  }

  const keys = new Map<string, Buffer>();
  for (const [keyId, value] of entries) {
    if (!KEY_ID_PATTERN.test(keyId)) {
      throw new Error(
        "Invalid SUPPLIER_CREDENTIAL_KEYS: key ids must be 1-64 letters, digits, . _ or -.",
      );
    }
    if (typeof value !== "string" || !BASE64_32_BYTES_PATTERN.test(value)) {
      throw new Error(
        `Invalid SUPPLIER_CREDENTIAL_KEYS: key "${keyId}" must be a base64-encoded 32-byte key.`,
      );
    }
    const bytes = Buffer.from(value, "base64");
    if (bytes.length !== 32) {
      throw new Error(
        `Invalid SUPPLIER_CREDENTIAL_KEYS: key "${keyId}" must decode to exactly 32 bytes.`,
      );
    }
    keys.set(keyId, bytes);
  }

  const activeKeyId = hasActive ? String(activeRaw) : undefined;
  if (!activeKeyId) {
    if (isProduction) {
      throw new Error(
        "Missing required environment variable: SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID. Set it to " +
          "one of the key ids in SUPPLIER_CREDENTIAL_KEYS.",
      );
    }
    return { keys, activeKeyId: entries[0]![0], source: "env" };
  }
  if (!KEY_ID_PATTERN.test(activeKeyId) || !keys.has(activeKeyId)) {
    throw new Error(
      "Invalid SUPPLIER_CREDENTIAL_ACTIVE_KEY_ID: must name a key id present in " +
        "SUPPLIER_CREDENTIAL_KEYS.",
    );
  }

  return { keys, activeKeyId, source: "env" };
}

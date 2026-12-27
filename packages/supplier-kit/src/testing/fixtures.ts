import type { SupplierErrorCategory } from "../errors.js";
import { SUPPLIER_OPERATIONS, type SupplierOperation } from "../operations.js";
import type { SupplierEnvironment } from "../types.js";

export const SUPPLIER_FIXTURE_SCHEMA_VERSION = 1 as const;

export type SupplierFixtureError = {
  readonly category: SupplierErrorCategory;
  readonly code: string;
  readonly message: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
};

export type SupplierFixtureRecord = {
  readonly id: string;
  readonly name: string;
  readonly operation: SupplierOperation;
  readonly request: unknown;
  readonly response?: unknown;
  readonly error?: SupplierFixtureError;
};

export type SupplierFixtureFile = {
  readonly kind: "supplier-fixture";
  readonly schemaVersion: typeof SUPPLIER_FIXTURE_SCHEMA_VERSION;
  /** Recorded fixtures committed to the repository must always be clearly fake/sanitized. */
  readonly fake: true;
  readonly supplierId: string;
  readonly environment: SupplierEnvironment;
  readonly recordedAt: string;
  readonly source: string;
  readonly records: readonly SupplierFixtureRecord[];
};

export type SupplierFixtureSanitizerOptions = {
  readonly placeholderEmail?: string;
  readonly placeholderPhone?: string;
  readonly placeholderName?: string;
  readonly placeholderToken?: string;
  readonly redactedSecret?: string;
  readonly redactedAddress?: string;
};

const DEFAULT_PLACEHOLDERS = {
  placeholderEmail: "fixture@example.invalid",
  placeholderPhone: "+00000000000",
  placeholderName: "Fixture Guest",
  placeholderToken: "fixture-redacted-token",
  redactedSecret: "[REDACTED_SECRET]",
  redactedAddress: "1 Fixture Street, Testville",
} as const;

const TOKEN_KEY_PATTERN = /(token|rate.?key|authorization|cookie|session)/i;
const SECRET_KEY_PATTERN =
  /(secret|password|passwd|api.?key|credential|private.?key|signature|cvv|cvc|card.?number|pan)/i;
const EMAIL_KEY_PATTERN = /(^|[_-])e?mail($|[_-])/i;
const PHONE_KEY_PATTERN = /(^|[_-])(phone|mobile|telephone|tel)($|[_-])/i;
const NAME_KEY_PATTERN = /(first|last|guest|full|sur)[_-]?name/i;
const ADDRESS_KEY_PATTERN = /(address|street|postal|postcode|zip)/i;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function sanitizeValue(
  value: unknown,
  options: Required<SupplierFixtureSanitizerOptions>,
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeValue(item, options));
  }
  if (value instanceof Date) return value.toISOString();
  if (!isRecord(value)) return value;

  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === "string" && TOKEN_KEY_PATTERN.test(key)) {
      result[key] = options.placeholderToken;
    } else if (typeof item === "string" && SECRET_KEY_PATTERN.test(key)) {
      result[key] = options.redactedSecret;
    } else if (EMAIL_KEY_PATTERN.test(key) && typeof item === "string") {
      result[key] = options.placeholderEmail;
    } else if (PHONE_KEY_PATTERN.test(key) && typeof item === "string") {
      result[key] = options.placeholderPhone;
    } else if (NAME_KEY_PATTERN.test(key) && typeof item === "string") {
      result[key] = options.placeholderName;
    } else if (ADDRESS_KEY_PATTERN.test(key) && typeof item === "string") {
      result[key] = options.redactedAddress;
    } else {
      // Recurse into objects/arrays (for example `rateKey`, whose token is redacted while its
      // expiry is preserved) instead of flattening structured values to a placeholder string.
      result[key] = sanitizeValue(item, options);
    }
  }
  return result;
}

/**
 * Deeply sanitises a recorded supplier request or response: secrets, credentials, auth headers,
 * opaque tokens, emails, phone numbers, guest names and addresses are replaced with clearly fake
 * fixture placeholders before anything is committed or shared.
 */
export function sanitizeSupplierFixtureValue<T>(
  value: T,
  options: SupplierFixtureSanitizerOptions = {},
): unknown {
  const resolved: Required<SupplierFixtureSanitizerOptions> = {
    placeholderEmail: options.placeholderEmail ?? DEFAULT_PLACEHOLDERS.placeholderEmail,
    placeholderPhone: options.placeholderPhone ?? DEFAULT_PLACEHOLDERS.placeholderPhone,
    placeholderName: options.placeholderName ?? DEFAULT_PLACEHOLDERS.placeholderName,
    placeholderToken: options.placeholderToken ?? DEFAULT_PLACEHOLDERS.placeholderToken,
    redactedSecret: options.redactedSecret ?? DEFAULT_PLACEHOLDERS.redactedSecret,
    redactedAddress: options.redactedAddress ?? DEFAULT_PLACEHOLDERS.redactedAddress,
  };
  return sanitizeValue(value, resolved);
}

export type CreateSupplierFixtureRecordInput = {
  readonly id: string;
  readonly name: string;
  readonly operation: SupplierOperation;
  readonly request: unknown;
  readonly response?: unknown;
  readonly error?: SupplierFixtureError;
  readonly sanitizer?: SupplierFixtureSanitizerOptions;
};

export function createSupplierFixtureRecord(
  input: CreateSupplierFixtureRecordInput,
): SupplierFixtureRecord {
  if (!input.id.trim()) throw new Error("A fixture record id is required");
  if (!input.name.trim()) throw new Error("A fixture record name is required");
  if (!SUPPLIER_OPERATIONS.includes(input.operation)) {
    throw new Error(`Unknown supplier fixture operation "${String(input.operation)}"`);
  }
  if (input.response === undefined && input.error === undefined) {
    throw new Error("A fixture record needs either a response or an error");
  }
  return {
    id: input.id,
    name: input.name,
    operation: input.operation,
    request: sanitizeSupplierFixtureValue(input.request, input.sanitizer),
    ...(input.response === undefined
      ? {}
      : { response: sanitizeSupplierFixtureValue(input.response, input.sanitizer) }),
    ...(input.error === undefined
      ? {}
      : {
          error: {
            ...input.error,
            message: String(sanitizeSupplierFixtureValue(input.error.message, input.sanitizer)),
          },
        }),
  };
}

export type CreateSupplierFixtureFileInput = {
  readonly supplierId: string;
  readonly environment: SupplierEnvironment;
  readonly recordedAt?: string;
  readonly source: string;
  readonly records: readonly CreateSupplierFixtureRecordInput[];
};

/**
 * Builds a sanitized, clearly fake fixture file. `recordedAt` defaults to the current time; ids
 * and requests are sanitised as thoroughly as responses.
 */
export function createSupplierFixtureFile(
  input: CreateSupplierFixtureFileInput,
): SupplierFixtureFile {
  if (!input.supplierId.trim()) throw new Error("A fixture supplierId is required");
  if (!input.source.trim()) throw new Error("A fixture source is required");
  const records = input.records.map((record) => createSupplierFixtureRecord(record));
  const ids = new Set<string>();
  for (const record of records) {
    if (ids.has(record.id)) throw new Error(`Duplicate fixture record id "${record.id}"`);
    ids.add(record.id);
  }
  return {
    kind: "supplier-fixture",
    schemaVersion: SUPPLIER_FIXTURE_SCHEMA_VERSION,
    fake: true,
    supplierId: input.supplierId,
    environment: input.environment,
    recordedAt: input.recordedAt ?? new Date().toISOString(),
    source: input.source,
    records,
  };
}

/**
 * Validates a fixture file read from JSON/text and forces it through sanitisation again. Recorded
 * files must declare `fake: true`; the parser refuses files that might contain unsanitised data.
 */
export function parseSupplierFixtureFile(
  input: unknown,
  options: SupplierFixtureSanitizerOptions = {},
): SupplierFixtureFile {
  if (!isRecord(input)) throw new Error("Supplier fixture file must be a JSON object");
  if (input.kind !== "supplier-fixture") {
    throw new Error('Supplier fixture file must have kind "supplier-fixture"');
  }
  if (input.schemaVersion !== SUPPLIER_FIXTURE_SCHEMA_VERSION) {
    throw new Error(`Unsupported supplier fixture schemaVersion ${String(input.schemaVersion)}`);
  }
  if (input.fake !== true) {
    throw new Error("Supplier fixture file must declare fake: true");
  }
  if (typeof input.supplierId !== "string" || !input.supplierId.trim()) {
    throw new Error("Supplier fixture file needs a supplierId");
  }
  if (input.environment !== "sandbox" && input.environment !== "production") {
    throw new Error("Supplier fixture file needs a valid environment");
  }
  if (typeof input.recordedAt !== "string" || Number.isNaN(Date.parse(input.recordedAt))) {
    throw new Error("Supplier fixture file needs an ISO recordedAt timestamp");
  }
  if (typeof input.source !== "string" || !input.source.trim()) {
    throw new Error("Supplier fixture file needs a source");
  }
  if (!Array.isArray(input.records)) {
    throw new Error("Supplier fixture file needs a records array");
  }

  const ids = new Set<string>();
  const records: SupplierFixtureRecord[] = [];
  for (const raw of input.records) {
    if (!isRecord(raw)) throw new Error("Each fixture record must be an object");
    if (typeof raw.id !== "string" || !raw.id.trim()) {
      throw new Error("Each fixture record needs an id");
    }
    if (ids.has(raw.id)) throw new Error(`Duplicate fixture record id "${raw.id}"`);
    ids.add(raw.id);
    if (typeof raw.name !== "string" || !raw.name.trim()) {
      throw new Error(`Fixture record "${raw.id}" needs a name`);
    }
    if (
      typeof raw.operation !== "string" ||
      !SUPPLIER_OPERATIONS.includes(raw.operation as SupplierOperation)
    ) {
      throw new Error(`Fixture record "${raw.id}" has an unknown operation`);
    }
    if (raw.response === undefined && raw.error === undefined) {
      throw new Error(`Fixture record "${raw.id}" needs a response or an error`);
    }
    let error: SupplierFixtureError | undefined;
    if (raw.error !== undefined) {
      if (!isRecord(raw.error)) {
        throw new Error(`Fixture record "${raw.id}" has an invalid error`);
      }
      if (
        raw.error.category !== "definitive" &&
        raw.error.category !== "retryable" &&
        raw.error.category !== "ambiguous"
      ) {
        throw new Error(`Fixture record "${raw.id}" has an invalid error category`);
      }
      if (typeof raw.error.code !== "string" || !raw.error.code.trim()) {
        throw new Error(`Fixture record "${raw.id}" error needs a code`);
      }
      if (typeof raw.error.message !== "string") {
        throw new Error(`Fixture record "${raw.id}" error needs a message`);
      }
      error = {
        category: raw.error.category,
        code: raw.error.code,
        message: raw.error.message,
        ...(typeof raw.error.httpStatus === "number" ? { httpStatus: raw.error.httpStatus } : {}),
        ...(typeof raw.error.retryAfterMs === "number"
          ? { retryAfterMs: raw.error.retryAfterMs }
          : {}),
      };
    }
    records.push(
      createSupplierFixtureRecord({
        id: raw.id,
        name: raw.name,
        operation: raw.operation as SupplierOperation,
        request: raw.request,
        response: raw.response,
        error,
        sanitizer: options,
      }),
    );
  }

  return {
    kind: "supplier-fixture",
    schemaVersion: SUPPLIER_FIXTURE_SCHEMA_VERSION,
    fake: true,
    supplierId: input.supplierId,
    environment: input.environment,
    recordedAt: input.recordedAt,
    source: input.source,
    records,
  };
}

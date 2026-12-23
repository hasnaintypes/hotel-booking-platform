import type { SupplierOperation } from "./operations.js";

/**
 * How a supplier failure affects the outcome of an operation:
 * - `definitive`: the supplier answered and the operation failed, or rejected the request.
 * - `retryable`: a transient failure where the request is known not to have been applied.
 * - `ambiguous`: transport failed after send (timeout/reset) and the outcome is `unknown`.
 */
export type SupplierErrorCategory = "definitive" | "retryable" | "ambiguous";

export type SupplierErrorOptions = {
  readonly operation?: SupplierOperation;
  readonly supplierId?: string;
  readonly code?: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly cause?: unknown;
};

/**
 * Base class for supplier failures. Subclasses carry the classification so callers never have
 * to guess from HTTP status or message text. Messages must be safe to log: never include
 * credentials, raw rate keys or guest PII.
 */
export class SupplierError extends Error {
  readonly category: SupplierErrorCategory;
  readonly operation?: SupplierOperation;
  readonly supplierId?: string;
  readonly code: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;

  protected constructor(
    message: string,
    category: SupplierErrorCategory,
    name: string,
    options: SupplierErrorOptions = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = name;
    this.category = category;
    this.code = options.code ?? category;
    if (options.operation !== undefined) this.operation = options.operation;
    if (options.supplierId !== undefined) this.supplierId = options.supplierId;
    if (options.httpStatus !== undefined) this.httpStatus = options.httpStatus;
    if (options.retryAfterMs !== undefined) this.retryAfterMs = options.retryAfterMs;
  }
}

/** The supplier processed the request and it failed or was rejected. */
export class SupplierDefinitiveError extends SupplierError {
  constructor(message: string, options: SupplierErrorOptions = {}) {
    super(message, "definitive", "SupplierDefinitiveError", options);
  }
}

/** A transient failure that may be retried only when the operation is classified safe. */
export class SupplierRetryableError extends SupplierError {
  constructor(message: string, options: SupplierErrorOptions = {}) {
    super(message, "retryable", "SupplierRetryableError", options);
  }
}

/** The request was sent and its outcome is unknown; reconcile, do not replay blindly. */
export class SupplierAmbiguousError extends SupplierError {
  constructor(message: string, options: SupplierErrorOptions = {}) {
    super(message, "ambiguous", "SupplierAmbiguousError", options);
  }
}

export function isSupplierError(value: unknown): value is SupplierError {
  return value instanceof SupplierError;
}

export function isDefinitiveSupplierError(value: unknown): value is SupplierDefinitiveError {
  return value instanceof SupplierDefinitiveError;
}

export function isRetryableSupplierError(value: unknown): value is SupplierRetryableError {
  return value instanceof SupplierRetryableError;
}

export function isAmbiguousSupplierError(value: unknown): value is SupplierAmbiguousError {
  return value instanceof SupplierAmbiguousError;
}

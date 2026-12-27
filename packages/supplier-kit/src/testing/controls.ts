import type { SupplierErrorCategory } from "../errors.js";
import type { SupplierOperation } from "../operations.js";

export type SupplierFailureControlOptions = {
  readonly code?: string;
  readonly message?: string;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  /** How many matching calls fail before the rule is consumed. Defaults to 1. */
  readonly remaining?: number;
};

/**
 * Optional controls an adapter test double can expose so the conformance suite can exercise
 * scenario-dependent behaviour (price drift, expiring tokens, injected failures, latency). Real
 * suppliers cannot be driven this way; checks that need controls are reported as skipped when an
 * adapter does not expose them.
 */
export interface SupplierConformanceControls {
  /** Clears mutable state between checks (bookings, quotes, queued failures, rate limits). */
  reset?(): void | Promise<void>;
  /** Applies a one-off net price change to the next quote returned by `checkRate`. */
  driftNextQuote?(deltaMinor: number): void | Promise<void>;
  /** Makes all already-issued rate keys expired. */
  expireRateKeys?(): void | Promise<void>;
  /** Queues a deterministic supplier error for the next matching operation call. */
  queueFailure?(
    operation: SupplierOperation,
    category: SupplierErrorCategory,
    options?: SupplierFailureControlOptions,
  ): void | Promise<void>;
  /** Overrides artificial latency for one operation, in milliseconds. */
  setLatency?(operation: SupplierOperation, latencyMs: number): void | Promise<void>;
}

import type { CurrencyCode } from "@hotel-booking/pricing";
import type { CancellationPolicy } from "@hotel-booking/pricing";
import {
  isAutomaticRetryAllowed,
  isSafeOperation,
  isUnsafeOperation,
  type SupplierOperation,
  type SupplierOperationSafety,
} from "./operations.js";
import { isSupplierError, type SupplierErrorCategory } from "./errors.js";

export type { CancellationPenalty, CancellationPolicy, CurrencyCode } from "@hotel-booking/pricing";

export type BoardBasis = "room_only" | "breakfast" | "half_board" | "full_board" | "all_inclusive";

export type RoomOccupancy = {
  readonly adultCount: number;
  readonly childCount: number;
};

/**
 * A supplier's opaque token with an expiry. Its contents are supplier-specific and must never
 * be exposed to guests or logged; the adapter and supplier modules treat it as an opaque value.
 */
export type OpaqueSupplierToken = {
  readonly token: string;
  readonly expiresAt: Date;
};

/** The supplier's rate key; an opaque token returned by search/checkRate and required to book. */
export type SupplierRateKey = OpaqueSupplierToken;

/**
 * Supplier net pricing before the platform's markup. All amounts are integer minor units in the
 * named currency; selling price and rounding are added by the pricing engine (M4-08).
 */
export type SupplierPrice = {
  readonly currency: CurrencyCode;
  readonly netAmountMinor: number;
  readonly taxesMinor: number;
  readonly feesMinor: number;
};

/**
 * A normalised, supplier-independent bookable offer. Field-level mapping from a concrete supplier
 * (for example HotelX) is verified separately in M4-14 before any compatibility claim is made.
 */
export type SupplierOffer = {
  readonly supplierId: string;
  readonly hotelId: string;
  readonly rateKey: SupplierRateKey;
  readonly checkIn: string;
  readonly checkOut: string;
  readonly occupancy: RoomOccupancy;
  readonly boardBasis: BoardBasis;
  readonly price: SupplierPrice;
  readonly cancellationPolicy: CancellationPolicy;
  readonly expiresAt: Date;
  readonly metadata?: Readonly<Record<string, unknown>>;
};

export type SupplierSearchRequest = {
  readonly hotelId?: string;
  readonly destination?: string;
  readonly checkIn: string;
  readonly checkOut: string;
  readonly occupancy: RoomOccupancy;
  readonly boardBasis?: BoardBasis;
  readonly currency?: CurrencyCode;
};

export type SupplierCheckRateRequest = {
  readonly offer: SupplierOffer;
};

export type SupplierCheckRateResult =
  | { readonly available: true; readonly offer: SupplierOffer }
  | { readonly available: false; readonly reason?: string };

export type SupplierGuest = {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly phone?: string;
};

export type SupplierBookRequest = {
  readonly offer: SupplierOffer;
  readonly guest: SupplierGuest;
  /** Stable supplier-facing client reference; also the idempotency reference for booking. */
  readonly clientReference: string;
  readonly specialRequests?: string;
};

export type SupplierConfirmationMode = "instant" | "on_request";

/**
 * Normalised booking status.
 * - `pending`: accepted/on request, confirmation is not final.
 * - `confirmed`: supplier confirmed the booking.
 * - `cancelled`: booking was cancelled or auto-cancelled.
 * - `unknown`: supplier outcome is unknown and must be reconciled via `getBooking`; never treat
 *   it as a confirmed booking or a definitive failure.
 */
export type SupplierBookingStatus = "pending" | "confirmed" | "cancelled" | "unknown";

export type SupplierBooking = {
  readonly supplierReference: string;
  readonly clientReference: string;
  readonly status: SupplierBookingStatus;
  readonly confirmationMode?: SupplierConfirmationMode;
  readonly cancellationPolicy?: CancellationPolicy;
  readonly metadata?: Readonly<Record<string, unknown>>;
};

export type SupplierCancelRequest = {
  readonly supplierReference: string;
  readonly clientReference?: string;
  readonly reason?: string;
};

export type SupplierCancelResult = {
  readonly supplierReference: string;
  /**
   * `cancelled` means cancellation was confirmed; `pending` means the request was received or
   * waitlisted but the booking is not confirmed cancelled; `unknown` means the outcome could not
   * be determined and must be reconciled via `getBooking`.
   */
  readonly status: "cancelled" | "pending" | "unknown";
  readonly cancellationChargeMinor?: number;
  readonly currency?: CurrencyCode;
  readonly metadata?: Readonly<Record<string, unknown>>;
};

/**
 * Look a booking up by either identity. Reconciliation uses `clientReference` so a failed or
 * ambiguous `book` can be resolved without re-sending the mutation.
 */
export type SupplierBookingLookup =
  | { readonly clientReference: string; readonly supplierReference?: string }
  | { readonly supplierReference: string; readonly clientReference?: string };

export type SupplierContentRequest = {
  readonly supplierHotelIds: readonly string[];
  readonly language?: string;
};

export type SupplierHotelContent = {
  readonly supplierHotelId: string;
  readonly name: string;
  readonly description?: string;
  readonly amenities?: readonly string[];
  readonly images?: readonly string[];
  readonly metadata?: Readonly<Record<string, unknown>>;
};

export type SupplierHealthStatus = "ok" | "degraded" | "down";

export type SupplierHealth = {
  readonly status: SupplierHealthStatus;
  readonly checkedAt: Date;
  readonly latencyMs?: number;
  readonly message?: string;
};

/** Per-supplier, per-environment configuration supplied by the registry/adapter factory. */
export type SupplierEnvironment = "sandbox" | "production";

export type SupplierSettings = Readonly<Record<string, unknown>>;

export type SupplierAdapterConfig<TSettings extends SupplierSettings = SupplierSettings> = {
  readonly supplierId: string;
  readonly environment: SupplierEnvironment;
  readonly settings: TSettings;
};

export type SupplierCallContext = {
  readonly requestId?: string;
  readonly signal?: AbortSignal;
};

export type SupplierCapabilities = {
  readonly operations: readonly SupplierOperation[];
  readonly markets: readonly string[];
  readonly currencies: readonly CurrencyCode[];
  readonly confirmationModes: readonly SupplierConfirmationMode[];
  /** How long a card authorisation can be held while the supplier confirms; when known. */
  readonly authorizationHoldMinutes?: number;
};

/**
 * The contract every supplier adapter implements. It follows a HotelX-style workflow order
 * (search -> quote/checkRate -> book with client reference -> cancel / booking read) with opaque
 * expiring tokens and per-supplier configuration. It is deliberately supplier-agnostic: concrete
 * HotelX details are verified in M4-14 before claiming compatibility. Adapters depend only on this
 * package and their own mappers, never on core booking/payment code (ADR-016).
 */
export interface SupplierAdapter {
  readonly supplierId: string;
  readonly capabilities: SupplierCapabilities;
  searchAvailability(
    request: SupplierSearchRequest,
    context?: SupplierCallContext,
  ): Promise<readonly SupplierOffer[]>;
  checkRate(
    request: SupplierCheckRateRequest,
    context?: SupplierCallContext,
  ): Promise<SupplierCheckRateResult>;
  book(request: SupplierBookRequest, context?: SupplierCallContext): Promise<SupplierBooking>;
  cancel(
    request: SupplierCancelRequest,
    context?: SupplierCallContext,
  ): Promise<SupplierCancelResult>;
  getBooking(
    request: SupplierBookingLookup,
    context?: SupplierCallContext,
  ): Promise<SupplierBooking | null>;
  fetchContent(
    request: SupplierContentRequest,
    context?: SupplierCallContext,
  ): Promise<readonly SupplierHotelContent[]>;
  healthCheck(context?: SupplierCallContext): Promise<SupplierHealth>;
}

/**
 * Whether the shared resilient client may replay a failed call. Unsafe operations never retry,
 * even for a retryable error; safe operations retry only transient failures known not to have
 * been applied. Ambiguous failures are always handed to reconciliation instead.
 */
export function shouldAutoRetry(operation: SupplierOperation, error: unknown): boolean {
  if (!isAutomaticRetryAllowed(operation)) return false;
  return isSupplierError(error) && error.category === "retryable";
}

export function operationErrorCategory(error: unknown): SupplierErrorCategory | "unknown" {
  return isSupplierError(error) ? error.category : "unknown";
}

export { isSafeOperation, isUnsafeOperation };
export type { SupplierOperation, SupplierOperationSafety };

import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierRetryableError,
  type SupplierErrorCategory,
} from "../errors.js";
import type { SupplierOperation } from "../operations.js";
import type {
  SupplierAdapter,
  SupplierBooking,
  SupplierBookRequest,
  SupplierBookingLookup,
  SupplierBookingStatus,
  SupplierCallContext,
  SupplierCancelRequest,
  SupplierCancelResult,
  SupplierCapabilities,
  SupplierCheckRateRequest,
  SupplierCheckRateResult,
  SupplierConfirmationMode,
  SupplierContentRequest,
  SupplierEnvironment,
  SupplierHealth,
  SupplierHealthStatus,
  SupplierHotelContent,
  SupplierOffer,
  SupplierSearchRequest,
} from "../types.js";
import type { SupplierConformanceControls, SupplierFailureControlOptions } from "./controls.js";

/** Injectable clock so tests can expire rate keys and refill rate limits without sleeping. */
export type MockSupplierClock = {
  now(): Date;
};

export type ConfigurableMockPriceDrift = {
  /** Added to the net amount once per issued rate key when it is first quoted. */
  readonly netAmountDeltaMinor?: number;
  /** Makes `checkRate` report the rate as unavailable. */
  readonly unavailable?: boolean;
};

export type ConfigurableMockRateLimit = {
  readonly capacity: number;
  readonly refillPerSecond: number;
};

export type ConfigurableMockFailure = SupplierFailureControlOptions & {
  /** Operation that fails; omit to fail every operation. */
  readonly operation?: SupplierOperation;
  readonly category: SupplierErrorCategory;
  /** How many matching calls fail before the rule is consumed. Defaults to 1. */
  readonly times?: number;
};

export type ConfigurableMockSupplierOptions = {
  readonly supplierId?: string;
  readonly environment?: SupplierEnvironment;
  readonly clock?: MockSupplierClock;
  /** Lifetime of rate keys and offers issued by search. Defaults to 15 minutes. */
  readonly tokenTtlMs?: number;
  /** Confirmation behaviour for `book`: `instant` -> confirmed, `on_request` -> pending. */
  readonly confirmationMode?: SupplierConfirmationMode;
  /** Artificial latency in milliseconds, either for every operation or per operation. */
  readonly latencyMs?: number | Partial<Record<SupplierOperation, number>>;
  /** Failure rules consumed in order; `times` controls how many calls each rule affects. */
  readonly failureProfile?: readonly ConfigurableMockFailure[];
  /** Per-mock token bucket across all operations. Set `false` to disable rate limiting. */
  readonly rateLimit?: ConfigurableMockRateLimit | false;
  /** Availability and price-drift behaviour reported by `checkRate`. */
  readonly priceDrift?: ConfigurableMockPriceDrift;
  /** Overrides for the advertised adapter capabilities. */
  readonly capabilities?: Partial<SupplierCapabilities>;
  readonly healthStatus?: SupplierHealthStatus;
  /** Status returned by `cancel`; defaults to `cancelled`. */
  readonly cancelStatus?: SupplierCancelResult["status"];
};

const HOUR_MS = 60 * 60 * 1_000;
const DAY_MS = 24 * HOUR_MS;

const DEFAULT_CAPABILITIES: SupplierCapabilities = {
  operations: [
    "searchAvailability",
    "checkRate",
    "book",
    "cancel",
    "getBooking",
    "fetchContent",
    "healthCheck",
  ],
  markets: ["GB", "FR", "US"],
  currencies: ["GBP", "EUR", "USD"],
  confirmationModes: ["instant", "on_request"],
  authorizationHoldMinutes: 30,
};

const DEFAULT_RATE_LIMIT: ConfigurableMockRateLimit = {
  capacity: 1_000,
  refillPerSecond: 1_000,
};

const DEFAULTS = {
  supplierId: "mock-supplier",
  environment: "sandbox" as SupplierEnvironment,
  tokenTtlMs: 15 * 60 * 1_000,
  confirmationMode: "instant" as SupplierConfirmationMode,
  healthStatus: "ok" as SupplierHealthStatus,
  cancelStatus: "cancelled" as SupplierCancelResult["status"],
};

type StoredQuote = {
  offer: SupplierOffer;
  expiresAt: Date;
  expired: boolean;
  drifted: boolean;
};

type StoredBooking = {
  booking: SupplierBooking;
  offer: SupplierOffer;
  cancelResult?: SupplierCancelResult;
};

type FailureRule = ConfigurableMockFailure & { remaining: number };

const clone = <T>(value: T): T => structuredClone(value);

const dateOnly = (date: Date): string => date.toISOString().slice(0, 10);

const sleepWithSignal = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal?.reason ?? new Error("aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(signal?.reason ?? new Error("aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

/**
 * Configurable in-process supplier used by adapter conformance tests and local development. It
 * models the full HotelX-style workflow with deterministic fake fixtures: expiring rate keys,
 * price/availability drift on quote, instant and on-request booking, idempotent client references,
 * cancellation policy charges, typed error profiles, rate limits and abort-aware latency.
 *
 * Every value it returns is synthetic and marked with `fake: true` in metadata; it is never a
 * substitute for supplier certification.
 */
export class ConfigurableMockSupplier implements SupplierAdapter, SupplierConformanceControls {
  readonly supplierId: string;
  readonly capabilities: SupplierCapabilities;
  readonly environment: SupplierEnvironment;

  private readonly clock: MockSupplierClock;
  private readonly tokenTtlMs: number;
  private readonly confirmationMode: SupplierConfirmationMode;
  private readonly latencyMs: number | Partial<Record<SupplierOperation, number>>;
  private readonly failureProfile: readonly ConfigurableMockFailure[];
  private readonly rateLimit: ConfigurableMockRateLimit | false;
  private readonly priceDrift: ConfigurableMockPriceDrift;
  private readonly defaultHealthStatus: SupplierHealthStatus;
  private readonly cancelStatus: SupplierCancelResult["status"];

  private quotes = new Map<string, StoredQuote>();
  private bookingsBySupplierRef = new Map<string, StoredBooking>();
  private bookingsByClientRef = new Map<string, StoredBooking>();
  private failures: FailureRule[] = [];
  private runtimeLatency = new Map<SupplierOperation, number>();
  private pendingQuoteDriftMinor = 0;
  private rateLimitState: { tokens: number; updatedAt: number } | undefined;
  private quoteCounter = 0;
  private bookingCounter = 0;

  constructor(options: ConfigurableMockSupplierOptions = {}) {
    this.supplierId = options.supplierId ?? DEFAULTS.supplierId;
    this.environment = options.environment ?? DEFAULTS.environment;
    this.clock = options.clock ?? { now: () => new Date() };
    this.tokenTtlMs = options.tokenTtlMs ?? DEFAULTS.tokenTtlMs;
    this.confirmationMode = options.confirmationMode ?? DEFAULTS.confirmationMode;
    this.latencyMs = options.latencyMs ?? 0;
    this.failureProfile = clone(options.failureProfile ?? []);
    this.rateLimit =
      options.rateLimit === undefined ? DEFAULT_RATE_LIMIT : clone(options.rateLimit);
    this.priceDrift = { ...options.priceDrift };
    this.defaultHealthStatus = options.healthStatus ?? DEFAULTS.healthStatus;
    this.cancelStatus = options.cancelStatus ?? DEFAULTS.cancelStatus;
    this.capabilities = {
      ...DEFAULT_CAPABILITIES,
      ...options.capabilities,
      operations: [...(options.capabilities?.operations ?? DEFAULT_CAPABILITIES.operations)],
      markets: [...(options.capabilities?.markets ?? DEFAULT_CAPABILITIES.markets)],
      currencies: [...(options.capabilities?.currencies ?? DEFAULT_CAPABILITIES.currencies)],
      confirmationModes: [
        ...(options.capabilities?.confirmationModes ?? DEFAULT_CAPABILITIES.confirmationModes),
      ],
    };
    this.reset();
  }

  /** Restores the pristine fixture state, including the configured failure profile. */
  reset(): void {
    this.quotes.clear();
    this.bookingsBySupplierRef.clear();
    this.bookingsByClientRef.clear();
    this.runtimeLatency.clear();
    this.pendingQuoteDriftMinor = 0;
    this.rateLimitState = undefined;
    this.quoteCounter = 0;
    this.bookingCounter = 0;
    this.failures = this.failureProfile.map((rule) => ({
      ...clone(rule),
      remaining: rule.times ?? rule.remaining ?? 1,
    }));
  }

  driftNextQuote(deltaMinor: number): void {
    if (!Number.isFinite(deltaMinor)) throw new Error("Price drift must be a finite number");
    this.pendingQuoteDriftMinor += Math.trunc(deltaMinor);
  }

  expireRateKeys(): void {
    for (const quote of this.quotes.values()) {
      quote.expired = true;
    }
  }

  queueFailure(
    operation: SupplierOperation,
    category: SupplierErrorCategory,
    options: SupplierFailureControlOptions = {},
  ): void {
    this.failures.push({
      ...options,
      operation,
      category,
      code: options.code ?? `mock_${category}`,
      remaining: options.remaining ?? 1,
    });
  }

  setLatency(operation: SupplierOperation, latencyMs: number): void {
    this.runtimeLatency.set(operation, Math.max(0, latencyMs));
  }

  /** Read-only snapshot of the created bookings, useful for assertions in mock-specific tests. */
  listBookings(): readonly SupplierBooking[] {
    return [...this.bookingsByClientRef.values()].map((entry) => clone(entry.booking));
  }

  private now(): Date {
    return this.clock.now();
  }

  private configuredLatency(operation: SupplierOperation): number {
    const runtime = this.runtimeLatency.get(operation);
    if (runtime !== undefined) return runtime;
    if (typeof this.latencyMs === "number") return this.latencyMs;
    return this.latencyMs[operation] ?? 0;
  }

  private abortError(operation: SupplierOperation): Error {
    const options = { operation, supplierId: this.supplierId, code: "timeout_after_send" };
    return operation === "book" || operation === "cancel"
      ? new SupplierAmbiguousError(
          `Mock supplier timed out after the ${operation} request was sent`,
          options,
        )
      : new SupplierRetryableError(`Mock supplier request was aborted during ${operation}`, {
          ...options,
          code: "aborted",
        });
  }

  private consumeRateLimit(operation: SupplierOperation): void {
    if (this.rateLimit === false) return;
    const now = this.now().getTime();
    if (!this.rateLimitState) {
      this.rateLimitState = { tokens: this.rateLimit.capacity, updatedAt: now };
    }
    const state = this.rateLimitState;
    const elapsedMs = Math.max(0, now - state.updatedAt);
    state.tokens = Math.min(
      this.rateLimit.capacity,
      state.tokens + (elapsedMs / 1_000) * this.rateLimit.refillPerSecond,
    );
    state.updatedAt = now;
    if (state.tokens >= 1) {
      state.tokens -= 1;
      return;
    }
    const retryAfterMs = Math.max(
      1,
      Math.ceil(((1 - state.tokens) / this.rateLimit.refillPerSecond) * 1_000),
    );
    throw new SupplierRetryableError("Mock supplier rate limit exceeded", {
      operation,
      supplierId: this.supplierId,
      code: "rate_limited",
      httpStatus: 429,
      retryAfterMs,
    });
  }

  private applyQueuedFailure(operation: SupplierOperation): void {
    const index = this.failures.findIndex(
      (rule) => rule.operation === undefined || rule.operation === operation,
    );
    if (index === -1) return;
    const rule = this.failures[index]!;
    rule.remaining -= 1;
    if (rule.remaining <= 0) this.failures.splice(index, 1);

    const message =
      rule.message ?? `Mock supplier simulated ${rule.category} failure for ${operation}`;
    const options = {
      operation,
      supplierId: this.supplierId,
      code: rule.code ?? `mock_${rule.category}`,
      ...(rule.httpStatus === undefined ? {} : { httpStatus: rule.httpStatus }),
      ...(rule.retryAfterMs === undefined ? {} : { retryAfterMs: rule.retryAfterMs }),
    };
    if (rule.category === "definitive") {
      throw new SupplierDefinitiveError(message, options);
    }
    if (rule.category === "retryable") {
      throw new SupplierRetryableError(message, options);
    }
    throw new SupplierAmbiguousError(message, options);
  }

  private async prepare(
    operation: SupplierOperation,
    context?: SupplierCallContext,
  ): Promise<void> {
    this.consumeRateLimit(operation);
    const latency = this.configuredLatency(operation);
    if (latency > 0) {
      try {
        await sleepWithSignal(latency, context?.signal);
      } catch {
        throw this.abortError(operation);
      }
    } else if (context?.signal?.aborted) {
      throw this.abortError(operation);
    }
    this.applyQueuedFailure(operation);
  }

  private offerForRequest(
    request: SupplierSearchRequest,
    index: number,
    token: string,
    expiresAt: Date,
  ): SupplierOffer {
    const checkInMs = Date.parse(`${request.checkIn}T00:00:00.000Z`);
    const checkOutMs = Date.parse(`${request.checkOut}T00:00:00.000Z`);
    const nights =
      Number.isFinite(checkInMs) && Number.isFinite(checkOutMs)
        ? Math.max(1, Math.round((checkOutMs - checkInMs) / DAY_MS))
        : 1;
    const baseNightlyMinor = index === 0 ? 12_000 : 15_500;
    const netAmountMinor = baseNightlyMinor * nights;
    const hotelId = request.hotelId ?? `fake-hotel-${index + 1}`;
    return {
      supplierId: this.supplierId,
      hotelId,
      rateKey: { token, expiresAt: clone(expiresAt) },
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      occupancy: { ...request.occupancy },
      boardBasis: request.boardBasis ?? "breakfast",
      price: {
        currency: request.currency ?? "GBP",
        netAmountMinor,
        taxesMinor: Math.max(1, nights) * 1_200,
        feesMinor: 500,
      },
      cancellationPolicy: {
        version: 1,
        source: "supplier",
        freeCancelHoursBeforeArrival: index === 0 ? 48 : 72,
        penalty: { type: "percent", percent: 25 },
        rawText: "Mock supplier synthetic cancellation policy (FAKE)",
      },
      expiresAt: clone(expiresAt),
      metadata: {
        fake: true,
        mock: true,
        fixture: "configurable-mock-supplier",
      },
    };
  }

  async searchAvailability(
    request: SupplierSearchRequest,
    context?: SupplierCallContext,
  ): Promise<readonly SupplierOffer[]> {
    await this.prepare("searchAvailability", context);
    const now = this.now();
    const expiresAt = new Date(now.getTime() + this.tokenTtlMs);
    const offers = [0, 1].map((index) => {
      this.quoteCounter += 1;
      const token = `fake-rate-key-${this.supplierId}-${this.quoteCounter}`;
      const offer = this.offerForRequest(request, index, token, expiresAt);
      this.quotes.set(token, {
        offer,
        expiresAt,
        expired: false,
        drifted: false,
      });
      return clone(offer);
    });
    return offers;
  }

  private requireQuote(token: string, operation: SupplierOperation): StoredQuote {
    const quote = this.quotes.get(token);
    if (!quote) {
      throw new SupplierDefinitiveError("Mock supplier does not recognise the rate key", {
        operation,
        supplierId: this.supplierId,
        code: "invalid_rate_key",
        httpStatus: 422,
      });
    }
    if (quote.expired || quote.expiresAt.getTime() <= this.now().getTime()) {
      throw new SupplierDefinitiveError("Mock supplier rate key has expired", {
        operation,
        supplierId: this.supplierId,
        code: "rate_key_expired",
        httpStatus: 422,
      });
    }
    return quote;
  }

  async checkRate(
    request: SupplierCheckRateRequest,
    context?: SupplierCallContext,
  ): Promise<SupplierCheckRateResult> {
    await this.prepare("checkRate", context);
    const quote = this.requireQuote(request.offer.rateKey.token, "checkRate");
    if (this.priceDrift.unavailable) {
      return { available: false, reason: "Mock supplier reports no availability (FAKE)" };
    }

    const controlDelta = this.pendingQuoteDriftMinor;
    this.pendingQuoteDriftMinor = 0;
    const configDelta = quote.drifted ? 0 : (this.priceDrift.netAmountDeltaMinor ?? 0);
    if (configDelta !== 0) quote.drifted = true;
    const delta = controlDelta + configDelta;
    if (delta !== 0) {
      quote.offer = {
        ...quote.offer,
        price: {
          ...quote.offer.price,
          netAmountMinor: Math.max(0, quote.offer.price.netAmountMinor + delta),
        },
      };
    }
    return { available: true, offer: clone(quote.offer) };
  }

  async book(
    request: SupplierBookRequest,
    context?: SupplierCallContext,
  ): Promise<SupplierBooking> {
    await this.prepare("book", context);
    if (!request.clientReference || !request.clientReference.trim()) {
      throw new SupplierDefinitiveError("A client reference is required to book", {
        operation: "book",
        supplierId: this.supplierId,
        code: "invalid_request",
        httpStatus: 400,
      });
    }
    const existing = this.bookingsByClientRef.get(request.clientReference);
    if (existing) return clone(existing.booking);

    this.requireQuote(request.offer.rateKey.token, "book");
    this.bookingCounter += 1;
    const supplierReference = `fake-booking-${this.supplierId}-${this.bookingCounter}`;
    const status: SupplierBookingStatus =
      this.confirmationMode === "on_request" ? "pending" : "confirmed";
    const booking: SupplierBooking = {
      supplierReference,
      clientReference: request.clientReference,
      status,
      confirmationMode: this.confirmationMode,
      cancellationPolicy: clone(request.offer.cancellationPolicy),
      metadata: { fake: true, mock: true },
    };
    const stored: StoredBooking = {
      booking,
      offer: clone(request.offer),
    };
    this.bookingsBySupplierRef.set(supplierReference, stored);
    this.bookingsByClientRef.set(request.clientReference, stored);
    return clone(booking);
  }

  private cancellationCharge(offer: SupplierOffer, now: Date): number {
    const totalMinor = offer.price.netAmountMinor + offer.price.taxesMinor + offer.price.feesMinor;
    const policy = offer.cancellationPolicy;
    const checkInMs = Date.parse(`${offer.checkIn}T00:00:00.000Z`);
    const checkOutMs = Date.parse(`${offer.checkOut}T00:00:00.000Z`);
    const nights =
      Number.isFinite(checkInMs) && Number.isFinite(checkOutMs)
        ? Math.max(1, Math.round((checkOutMs - checkInMs) / DAY_MS))
        : 1;

    if (
      Number.isFinite(checkInMs) &&
      policy.freeCancelHoursBeforeArrival !== null &&
      now.getTime() <= checkInMs - policy.freeCancelHoursBeforeArrival * HOUR_MS
    ) {
      return 0;
    }

    const penalty = policy.penalty;
    if (penalty.type === "full") return totalMinor;
    if (penalty.type === "percent") {
      const percent = Math.min(100, Math.max(0, penalty.percent));
      return Math.min(totalMinor, Math.round((totalMinor * percent) / 100));
    }
    const nightsPenalty = Math.min(nights, Math.max(0, penalty.nights));
    return Math.min(totalMinor, Math.round((offer.price.netAmountMinor * nightsPenalty) / nights));
  }

  private findBooking(request: SupplierCancelRequest): StoredBooking | undefined {
    if (request.supplierReference) {
      const byReference = this.bookingsBySupplierRef.get(request.supplierReference);
      if (byReference) return byReference;
    }
    if (request.clientReference) {
      return this.bookingsByClientRef.get(request.clientReference);
    }
    return undefined;
  }

  async cancel(
    request: SupplierCancelRequest,
    context?: SupplierCallContext,
  ): Promise<SupplierCancelResult> {
    await this.prepare("cancel", context);
    const record = this.findBooking(request);
    if (!record) {
      throw new SupplierDefinitiveError("Mock supplier booking was not found", {
        operation: "cancel",
        supplierId: this.supplierId,
        code: "booking_not_found",
        httpStatus: 404,
      });
    }
    if (record.cancelResult) return clone(record.cancelResult);

    const result: SupplierCancelResult = {
      supplierReference: record.booking.supplierReference,
      status: this.cancelStatus,
      ...(this.cancelStatus === "cancelled"
        ? {
            cancellationChargeMinor: this.cancellationCharge(record.offer, this.now()),
            currency: record.offer.price.currency,
          }
        : {}),
      metadata: { fake: true, mock: true },
    };
    if (this.cancelStatus === "cancelled") {
      record.booking = { ...record.booking, status: "cancelled" };
    }
    record.cancelResult = result;
    return clone(result);
  }

  async getBooking(
    request: SupplierBookingLookup,
    context?: SupplierCallContext,
  ): Promise<SupplierBooking | null> {
    await this.prepare("getBooking", context);
    const clientReference = "clientReference" in request ? request.clientReference : undefined;
    const supplierReference =
      "supplierReference" in request ? request.supplierReference : undefined;
    if (!clientReference && !supplierReference) {
      throw new SupplierDefinitiveError("A client or supplier reference is required", {
        operation: "getBooking",
        supplierId: this.supplierId,
        code: "invalid_request",
        httpStatus: 400,
      });
    }
    const record =
      (supplierReference ? this.bookingsBySupplierRef.get(supplierReference) : undefined) ??
      (clientReference ? this.bookingsByClientRef.get(clientReference) : undefined);
    return record ? clone(record.booking) : null;
  }

  async fetchContent(
    request: SupplierContentRequest,
    context?: SupplierCallContext,
  ): Promise<readonly SupplierHotelContent[]> {
    await this.prepare("fetchContent", context);
    return request.supplierHotelIds.map((supplierHotelId) => ({
      supplierHotelId,
      name: `[FAKE] Mock Hotel ${supplierHotelId}`,
      description:
        "Synthetic fixture content from the configurable mock supplier. This is not a real property.",
      amenities: ["Mock WiFi", "Fake Breakfast"],
      images: ["https://example.invalid/fake-hotel.jpg"],
      metadata: { fake: true, mock: true },
    }));
  }

  async healthCheck(context?: SupplierCallContext): Promise<SupplierHealth> {
    await this.prepare("healthCheck", context);
    return {
      status: this.defaultHealthStatus,
      checkedAt: clone(this.now()),
      latencyMs: this.configuredLatency("healthCheck"),
      message:
        this.defaultHealthStatus === "ok"
          ? "Mock supplier is healthy (FAKE)"
          : `Mock supplier is ${this.defaultHealthStatus} (FAKE)`,
    };
  }
}

/** Default synthetic search window used by tests: far enough ahead to be inside free cancellation. */
export const MOCK_FUTURE_SEARCH_DATES = (clock: MockSupplierClock = { now: () => new Date() }) => {
  const now = clock.now();
  const checkIn = new Date(now.getTime() + 30 * DAY_MS);
  const checkOut = new Date(checkIn.getTime() + 2 * DAY_MS);
  return { checkIn: dateOnly(checkIn), checkOut: dateOnly(checkOut) };
};

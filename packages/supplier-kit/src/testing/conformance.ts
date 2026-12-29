import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierError,
  SupplierRetryableError,
  type SupplierErrorCategory,
} from "../errors.js";
import { DEFAULT_SUPPLIER_HTTP_OPERATION_TIMEOUTS } from "../http/http-client.js";
import { SUPPLIER_OPERATIONS, type SupplierOperation } from "../operations.js";
import type {
  SupplierAdapter,
  SupplierBooking,
  SupplierBookRequest,
  SupplierCancelResult,
  SupplierCapabilities,
  SupplierGuest,
  SupplierOffer,
  SupplierSearchRequest,
} from "../types.js";
import { ConfigurableMockSupplier } from "./configurable-mock-supplier.js";
import type { SupplierConformanceControls } from "./controls.js";

export const SUPPLIER_CONFORMANCE_CHECKS = [
  "contract.adapter-shape",
  "contract.search-availability",
  "contract.check-rate",
  "quote.price-drift",
  "quote.expiring-token",
  "book.idempotent-client-reference",
  "book.confirmation-mode",
  "book.cancellation-policy",
  "cancel.idempotent",
  "errors.classification",
  "errors.failure-profiles",
  "timeouts.operation-budgets",
  "timeouts.abort-safety",
] as const;

export type SupplierConformanceCheckName = (typeof SUPPLIER_CONFORMANCE_CHECKS)[number];

export type SupplierConformanceCheckResult = {
  readonly name: SupplierConformanceCheckName;
  readonly status: "passed" | "failed" | "skipped";
  readonly durationMs: number;
  readonly detail?: string;
};

export type SupplierConformanceReport = {
  readonly adapterId: string;
  readonly checks: readonly SupplierConformanceCheckResult[];
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
  readonly ok: boolean;
};

export type SupplierConformanceOptions = {
  /** Optional scenario controls; auto-detected for `ConfigurableMockSupplier`. */
  readonly controls?: SupplierConformanceControls;
  /** Clock used to build valid search dates. Defaults to the wall clock. */
  readonly now?: () => Date;
  /** Base search request; defaults to a future 2-night, 2-adult stay in London. */
  readonly searchRequest?: SupplierSearchRequest;
  /** Per-operation deadlines enforced by `timeouts.operation-budgets`. */
  readonly budgetsMs?: Partial<Record<SupplierOperation, number>>;
  /** Prefix for generated client references; random by default to avoid cross-run collisions. */
  readonly requestPrefix?: string;
};

let referenceCounter = 0;

// Unique enough for test client references; conformance runs are not security-sensitive.
const referenceTag = (): string => {
  referenceCounter += 1;
  return `${Date.now().toString(36)}-${referenceCounter.toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
};

const CHECK_NAMES = new Set<string>(SUPPLIER_CONFORMANCE_CHECKS);
const BOARD_BASES = ["room_only", "breakfast", "half_board", "full_board", "all_inclusive"];
const DAY_MS = 24 * 60 * 60 * 1_000;
const REQUIRED_METHODS = [
  "searchAvailability",
  "checkRate",
  "book",
  "cancel",
  "getBooking",
  "fetchContent",
  "healthCheck",
] as const;

type CheckContext = {
  readonly adapter: SupplierAdapter;
  readonly controls: SupplierConformanceControls | undefined;
  readonly now: () => Date;
  readonly searchRequest: SupplierSearchRequest;
  readonly budgetsMs: Record<SupplierOperation, number>;
  readonly prefix: string;
  readonly guest: SupplierGuest;
};

type CheckOutcome = void | "skipped";

type CheckDefinition = {
  readonly name: SupplierConformanceCheckName;
  readonly run: (context: CheckContext) => Promise<CheckOutcome> | CheckOutcome;
};

class SkipCheck extends Error {
  constructor() {
    super("skipped");
    this.name = "SkipCheck";
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const dateOnly = (date: Date): string => date.toISOString().slice(0, 10);

const defaultSearchRequest = (now: Date): SupplierSearchRequest => {
  const checkIn = new Date(now.getTime() + 60 * DAY_MS);
  const checkOut = new Date(checkIn.getTime() + 2 * DAY_MS);
  return {
    destination: "London",
    checkIn: dateOnly(checkIn),
    checkOut: dateOnly(checkOut),
    occupancy: { adultCount: 2, childCount: 0 },
    boardBasis: "breakfast",
    currency: "GBP",
  };
};

const expectedErrorClass = (category: SupplierErrorCategory) => {
  if (category === "definitive") return SupplierDefinitiveError;
  if (category === "retryable") return SupplierRetryableError;
  return SupplierAmbiguousError;
};

const assertSupplierError = (
  error: unknown,
  category: SupplierErrorCategory,
  label: string,
): SupplierError => {
  const expected = expectedErrorClass(category);
  assert(
    error instanceof SupplierError,
    `${label}: expected a SupplierError (${category}) but got ${
      error instanceof Error ? `${error.name}: ${error.message}` : String(error)
    }`,
  );
  assert(
    error instanceof expected && error.category === category,
    `${label}: expected ${expected.name} (${category}) but got ${error.name} (${error.category})`,
  );
  return error;
};

const expectCategory = async (
  action: () => Promise<unknown>,
  category: SupplierErrorCategory,
  label: string,
): Promise<SupplierError> => {
  try {
    await action();
  } catch (error) {
    return assertSupplierError(error, category, label);
  }
  throw new Error(`${label}: expected a ${category} SupplierError but the call succeeded`);
};

const capture = async <T>(
  action: () => Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> => {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    return { ok: false, error };
  }
};

function validateCancellationPolicy(value: unknown, label: string): void {
  assert(isRecord(value), `${label}: cancellationPolicy must be an object`);
  assert(value.version === 1, `${label}: cancellationPolicy.version must be 1`);
  assert(
    value.source === "managed" || value.source === "supplier",
    `${label}: cancellationPolicy.source must be managed or supplier`,
  );
  assert(
    value.freeCancelHoursBeforeArrival === null ||
      (typeof value.freeCancelHoursBeforeArrival === "number" &&
        Number.isFinite(value.freeCancelHoursBeforeArrival) &&
        value.freeCancelHoursBeforeArrival >= 0),
    `${label}: freeCancelHoursBeforeArrival must be null or a non-negative number`,
  );
  const penalty = value.penalty;
  assert(isRecord(penalty), `${label}: cancellationPolicy.penalty must be an object`);
  assert(
    penalty.type === "percent" || penalty.type === "nights" || penalty.type === "full",
    `${label}: cancellationPolicy.penalty has an unknown type`,
  );
  if (penalty.type === "percent") {
    assert(
      typeof penalty.percent === "number" &&
        Number.isFinite(penalty.percent) &&
        penalty.percent >= 0 &&
        penalty.percent <= 100,
      `${label}: percent penalty must be between 0 and 100`,
    );
  }
  if (penalty.type === "nights") {
    assert(
      typeof penalty.nights === "number" && Number.isFinite(penalty.nights) && penalty.nights >= 0,
      `${label}: nights penalty must be non-negative`,
    );
  }
}

function validateOffer(offer: unknown, supplierId: string, now: Date, label: string): void {
  assert(isRecord(offer), `${label}: offer must be an object`);
  assert(
    typeof offer.supplierId === "string" && offer.supplierId === supplierId,
    `${label}: offer.supplierId must equal the adapter supplierId "${supplierId}"`,
  );
  assert(typeof offer.hotelId === "string" && offer.hotelId.trim(), `${label}: hotelId missing`);
  const rateKey = offer.rateKey;
  assert(isRecord(rateKey), `${label}: rateKey must be an object`);
  assert(
    typeof rateKey.token === "string" && rateKey.token.trim(),
    `${label}: rateKey.token missing`,
  );
  assert(
    rateKey.expiresAt instanceof Date && Number.isFinite(rateKey.expiresAt.getTime()),
    `${label}: rateKey.expiresAt must be a Date`,
  );
  assert(
    rateKey.expiresAt.getTime() > now.getTime(),
    `${label}: rateKey.expiresAt must be in the future`,
  );
  assert(
    typeof offer.checkIn === "string" && typeof offer.checkOut === "string",
    `${label}: checkIn/checkOut must be date strings`,
  );
  const occupancy = offer.occupancy;
  assert(isRecord(occupancy), `${label}: occupancy missing`);
  assert(
    Number.isInteger(occupancy.adultCount) &&
      Number.isInteger(occupancy.childCount) &&
      (occupancy.adultCount as number) >= 0 &&
      (occupancy.childCount as number) >= 0,
    `${label}: occupancy counts must be non-negative integers`,
  );
  assert(
    typeof offer.boardBasis === "string" && BOARD_BASES.includes(offer.boardBasis),
    `${label}: boardBasis is invalid`,
  );
  const price = offer.price;
  assert(isRecord(price), `${label}: price missing`);
  assert(
    typeof price.currency === "string" && /^[A-Z]{3}$/.test(price.currency),
    `${label}: price.currency must be an uppercase 3-letter code`,
  );
  for (const field of ["netAmountMinor", "taxesMinor", "feesMinor"]) {
    assert(
      Number.isInteger(price[field]) && (price[field] as number) >= 0,
      `${label}: price.${field} must be a non-negative integer`,
    );
  }
  validateCancellationPolicy(offer.cancellationPolicy, label);
  assert(
    offer.expiresAt instanceof Date && Number.isFinite(offer.expiresAt.getTime()),
    `${label}: offer.expiresAt must be a Date`,
  );
  assert(
    offer.expiresAt.getTime() > now.getTime(),
    `${label}: offer.expiresAt must be in the future`,
  );
  if (offer.metadata !== undefined) {
    assert(isRecord(offer.metadata), `${label}: metadata must be an object when present`);
  }
}

function validateBooking(
  booking: unknown,
  supplierId: string,
  expectedClientReference: string | undefined,
  label: string,
): SupplierBooking {
  assert(isRecord(booking), `${label}: booking must be an object`);
  assert(
    typeof booking.supplierReference === "string" && booking.supplierReference.trim(),
    `${label}: supplierReference missing`,
  );
  assert(
    typeof booking.clientReference === "string" && booking.clientReference.trim(),
    `${label}: clientReference missing`,
  );
  if (expectedClientReference !== undefined) {
    assert(
      booking.clientReference === expectedClientReference,
      `${label}: booking.clientReference must echo the request clientReference`,
    );
  }
  assert(
    booking.status === "pending" ||
      booking.status === "confirmed" ||
      booking.status === "cancelled" ||
      booking.status === "unknown",
    `${label}: booking status is invalid`,
  );
  if (booking.confirmationMode !== undefined) {
    assert(
      booking.confirmationMode === "instant" || booking.confirmationMode === "on_request",
      `${label}: confirmationMode is invalid`,
    );
  }
  if (booking.cancellationPolicy !== undefined) {
    validateCancellationPolicy(booking.cancellationPolicy, label);
  }
  if (booking.metadata !== undefined) {
    assert(isRecord(booking.metadata), `${label}: metadata must be an object when present`);
  }
  assert(typeof supplierId === "string" && supplierId.length > 0, "supplierId missing");
  return booking as unknown as SupplierBooking;
}

function validateCancelResult(
  result: unknown,
  supplierReference: string,
  offer: SupplierOffer,
  label: string,
): SupplierCancelResult {
  assert(isRecord(result), `${label}: cancel result must be an object`);
  assert(
    typeof result.supplierReference === "string" && result.supplierReference === supplierReference,
    `${label}: cancel result supplierReference must match the booked reference`,
  );
  assert(
    result.status === "cancelled" || result.status === "pending" || result.status === "unknown",
    `${label}: cancel status is invalid`,
  );
  if (result.cancellationChargeMinor !== undefined) {
    const total = offer.price.netAmountMinor + offer.price.taxesMinor + offer.price.feesMinor;
    assert(
      Number.isInteger(result.cancellationChargeMinor) &&
        (result.cancellationChargeMinor as number) >= 0 &&
        (result.cancellationChargeMinor as number) <= total,
      `${label}: cancellationChargeMinor must be an integer between 0 and the booking total`,
    );
  }
  if (result.currency !== undefined) {
    assert(
      typeof result.currency === "string" && /^[A-Z]{3}$/.test(result.currency),
      `${label}: cancellation currency must be an uppercase 3-letter code`,
    );
  }
  return result as unknown as SupplierCancelResult;
}

const asSupplierGuest = (prefix: string): SupplierGuest => ({
  firstName: "Conformance",
  lastName: "Guest",
  email: `${prefix}-guest@example.invalid`,
  phone: "+00000000000",
});

const requireControls = (context: CheckContext): SupplierConformanceControls => {
  if (!context.controls) throw new SkipCheck();
  return context.controls;
};

const runSearch = async (context: CheckContext): Promise<readonly SupplierOffer[]> => {
  const offers = await context.adapter.searchAvailability(context.searchRequest);
  assert(Array.isArray(offers), "searchAvailability must resolve to an array");
  assert(offers.length > 0, "searchAvailability returned no offers for the conformance stay");
  offers.forEach((offer, index) =>
    validateOffer(offer, context.adapter.supplierId, context.now(), `search offer[${index}]`),
  );
  return offers;
};

const quoteOffer = async (context: CheckContext): Promise<SupplierOffer> => {
  const offers = await runSearch(context);
  const result = await context.adapter.checkRate({ offer: offers[0]! });
  assert(isRecord(result), "checkRate must resolve to an object");
  assert(typeof result.available === "boolean", "checkRate.available must be a boolean");
  if (!result.available) {
    const reason = (result as { readonly reason?: unknown }).reason;
    assert(
      reason === undefined || typeof reason === "string",
      "checkRate.reason must be a string when present",
    );
    throw new Error("checkRate was expected to be available for a freshly searched offer");
  }
  validateOffer(result.offer, context.adapter.supplierId, context.now(), "checkRate offer");
  return result.offer as SupplierOffer;
};

const bookOffer = async (context: CheckContext, offer: SupplierOffer, label: string) => {
  const clientReference = `${context.prefix}-${label}-${referenceTag()}`;
  const request: SupplierBookRequest = {
    offer,
    guest: context.guest,
    clientReference,
  };
  const booking = validateBooking(
    await context.adapter.book(request),
    context.adapter.supplierId,
    clientReference,
    label,
  );
  return { request, booking, clientReference };
};

const CHECK_DEFINITIONS: readonly CheckDefinition[] = [
  {
    name: "contract.adapter-shape",
    run: ({ adapter }) => {
      assert(
        typeof adapter.supplierId === "string" && adapter.supplierId.trim().length > 0,
        "adapter.supplierId must be a non-empty string",
      );
      const capabilities: SupplierCapabilities | undefined = adapter.capabilities;
      assert(isRecord(capabilities), "adapter.capabilities must be present");
      for (const field of ["operations", "markets", "currencies", "confirmationModes"] as const) {
        assert(Array.isArray(capabilities[field]), `capabilities.${field} must be an array`);
      }
      assert(capabilities.operations.length > 0, "capabilities.operations must not be empty");
      assert(
        new Set(capabilities.operations).size === capabilities.operations.length,
        "capabilities.operations must not contain duplicates",
      );
      for (const operation of capabilities.operations) {
        assert(
          SUPPLIER_OPERATIONS.includes(operation as SupplierOperation),
          `capabilities.operations contains unknown operation "${String(operation)}"`,
        );
      }
      assert(capabilities.markets.length > 0, "capabilities.markets must not be empty");
      assert(capabilities.currencies.length > 0, "capabilities.currencies must not be empty");
      assert(
        new Set(capabilities.currencies).size === capabilities.currencies.length,
        "capabilities.currencies must not contain duplicates",
      );
      for (const currency of capabilities.currencies) {
        assert(
          typeof currency === "string" && /^[A-Z]{3}$/.test(currency),
          `capabilities.currencies contains invalid currency "${String(currency)}"`,
        );
      }
      assert(
        capabilities.confirmationModes.length > 0 &&
          capabilities.confirmationModes.every(
            (mode) => mode === "instant" || mode === "on_request",
          ),
        "capabilities.confirmationModes must contain instant/on_request modes",
      );
      if (capabilities.authorizationHoldMinutes !== undefined) {
        assert(
          Number.isInteger(capabilities.authorizationHoldMinutes) &&
            capabilities.authorizationHoldMinutes >= 0,
          "capabilities.authorizationHoldMinutes must be a non-negative integer",
        );
      }
      for (const method of REQUIRED_METHODS) {
        assert(
          typeof (adapter as unknown as Record<string, unknown>)[method] === "function",
          `adapter.${method} must be a function`,
        );
      }
    },
  },
  {
    name: "contract.search-availability",
    run: async (context) => {
      const offers = await runSearch(context);
      assert(offers.length > 0, "searchAvailability returned no offers");
    },
  },
  {
    name: "contract.check-rate",
    run: async (context) => {
      await quoteOffer(context);
    },
  },
  {
    name: "quote.price-drift",
    run: async (context) => {
      const controls = requireControls(context);
      if (!controls.driftNextQuote) throw new SkipCheck();
      const offers = await runSearch(context);
      const base = await context.adapter.checkRate({ offer: offers[0]! });
      assert(
        isRecord(base) && base.available === true,
        "quote.price-drift: initial checkRate must be available",
      );
      validateOffer(base.offer, context.adapter.supplierId, context.now(), "baseline quote");
      const baseOffer = base.offer as SupplierOffer;
      await controls.driftNextQuote(1_500);
      const drifted = await context.adapter.checkRate({ offer: baseOffer });
      assert(
        isRecord(drifted) && drifted.available === true,
        "quote.price-drift: drifted checkRate must still be available",
      );
      validateOffer(drifted.offer, context.adapter.supplierId, context.now(), "drifted quote");
      const driftedOffer = drifted.offer as SupplierOffer;
      assert(
        driftedOffer.price.currency === baseOffer.price.currency,
        "quote.price-drift: drifted quote changed currency",
      );
      const delta = driftedOffer.price.netAmountMinor - baseOffer.price.netAmountMinor;
      assert(
        delta === 1_500,
        `quote.price-drift: expected netAmountMinor to move by 1500 minor units, moved by ${delta}`,
      );
      assert(
        driftedOffer.price.netAmountMinor >= 0,
        "quote.price-drift: drifted netAmountMinor must not be negative",
      );
      assert(
        driftedOffer.rateKey.token === baseOffer.rateKey.token ||
          driftedOffer.rateKey.token.length > 0,
        "quote.price-drift: drifted offer must keep a usable rate key",
      );
    },
  },
  {
    name: "quote.expiring-token",
    run: async (context) => {
      const controls = requireControls(context);
      if (!controls.expireRateKeys) throw new SkipCheck();
      const offer = await quoteOffer(context);
      await controls.expireRateKeys();
      const check = await capture(() => context.adapter.checkRate({ offer }));
      if (check.ok) {
        assert(
          isRecord(check.value) && check.value.available === false,
          "quote.expiring-token: expired rate key must not quote as available",
        );
      } else {
        assertSupplierError(
          (check as { error: unknown }).error,
          "definitive",
          "quote.expiring-token checkRate",
        );
      }
      await expectCategory(
        () =>
          context.adapter.book({
            offer,
            guest: context.guest,
            clientReference: `${context.prefix}-expired-${referenceTag()}`,
          }),
        "definitive",
        "quote.expiring-token book",
      );
    },
  },
  {
    name: "book.idempotent-client-reference",
    run: async (context) => {
      const offer = await quoteOffer(context);
      const { request, booking, clientReference } = await bookOffer(context, offer, "idempotent");
      assert(
        booking.status === "confirmed" || booking.status === "pending",
        `book.idempotent-client-reference: expected confirmed/pending, got ${booking.status}`,
      );
      const replay = validateBooking(
        await context.adapter.book(request),
        context.adapter.supplierId,
        clientReference,
        "duplicate book replay",
      );
      assert(
        replay.supplierReference === booking.supplierReference,
        "book.idempotent-client-reference: duplicate client reference must return the same supplierReference",
      );
      assert(
        replay.status === booking.status,
        "book.idempotent-client-reference: duplicate client reference changed the booking status",
      );
      const lookup = await context.adapter.getBooking({ clientReference });
      assert(
        lookup !== null,
        "book.idempotent-client-reference: getBooking did not find the booked client reference",
      );
      validateBooking(lookup, context.adapter.supplierId, clientReference, "getBooking lookup");
      assert(
        lookup.supplierReference === booking.supplierReference,
        "book.idempotent-client-reference: getBooking returned a different supplierReference",
      );
      assert(
        lookup.status === booking.status,
        "book.idempotent-client-reference: getBooking status differs from the booking result",
      );
    },
  },
  {
    name: "book.confirmation-mode",
    run: async (context) => {
      const offer = await quoteOffer(context);
      const { booking } = await bookOffer(context, offer, "confirmation-mode");
      assert(
        booking.confirmationMode === "instant" || booking.confirmationMode === "on_request",
        "book.confirmation-mode: booking must report its confirmationMode",
      );
      assert(
        context.adapter.capabilities.confirmationModes.includes(booking.confirmationMode),
        "book.confirmation-mode: booking confirmationMode must be advertised in capabilities",
      );
      if (booking.confirmationMode === "instant") {
        assert(
          booking.status === "confirmed",
          `book.confirmation-mode: instant confirmation must be confirmed, got ${booking.status}`,
        );
      } else {
        assert(
          booking.status === "pending",
          `book.confirmation-mode: on_request confirmation must be pending, got ${booking.status}`,
        );
      }
    },
  },
  {
    name: "book.cancellation-policy",
    run: async (context) => {
      const offer = await quoteOffer(context);
      const { booking } = await bookOffer(context, offer, "cancellation-policy");
      if (booking.cancellationPolicy !== undefined) {
        validateCancellationPolicy(booking.cancellationPolicy, "booked cancellation policy");
        assert(
          JSON.stringify(booking.cancellationPolicy) === JSON.stringify(offer.cancellationPolicy),
          "book.cancellation-policy: booking policy must match the quoted offer policy",
        );
      }
      const cancel = validateCancelResult(
        await context.adapter.cancel({
          supplierReference: booking.supplierReference,
          clientReference: booking.clientReference,
        }),
        booking.supplierReference,
        offer,
        "cancellation policy cancel",
      );
      if (
        cancel.status === "cancelled" &&
        cancel.cancellationChargeMinor !== undefined &&
        cancel.currency !== undefined
      ) {
        assert(
          cancel.currency === offer.price.currency,
          "book.cancellation-policy: cancellation currency must match the offer currency",
        );
      }
      const policy = offer.cancellationPolicy;
      if (
        cancel.status === "cancelled" &&
        cancel.cancellationChargeMinor !== undefined &&
        policy.freeCancelHoursBeforeArrival !== null
      ) {
        const checkInMs = Date.parse(`${offer.checkIn}T00:00:00.000Z`);
        const deadline = checkInMs - policy.freeCancelHoursBeforeArrival * 60 * 60 * 1_000;
        if (Number.isFinite(checkInMs) && context.now().getTime() <= deadline) {
          assert(
            cancel.cancellationChargeMinor === 0,
            "book.cancellation-policy: a booking inside the free-cancellation window must not charge",
          );
        }
      }
    },
  },
  {
    name: "cancel.idempotent",
    run: async (context) => {
      const offer = await quoteOffer(context);
      const { booking } = await bookOffer(context, offer, "cancel");
      const first = validateCancelResult(
        await context.adapter.cancel({
          supplierReference: booking.supplierReference,
          clientReference: booking.clientReference,
        }),
        booking.supplierReference,
        offer,
        "first cancel",
      );
      if (first.status === "cancelled") {
        const lookup = await context.adapter.getBooking({
          clientReference: booking.clientReference,
        });
        assert(lookup !== null, "cancel.idempotent: getBooking did not find the cancelled booking");
        validateBooking(
          lookup,
          context.adapter.supplierId,
          booking.clientReference,
          "cancelled getBooking",
        );
        assert(
          lookup.status === "cancelled",
          `cancel.idempotent: booking should read cancelled after cancel, got ${lookup.status}`,
        );
      }
      const replay = validateCancelResult(
        await context.adapter.cancel({
          supplierReference: booking.supplierReference,
          clientReference: booking.clientReference,
        }),
        booking.supplierReference,
        offer,
        "duplicate cancel",
      );
      assert(
        replay.status === first.status,
        "cancel.idempotent: duplicate cancel changed the cancellation status",
      );
      if (
        first.cancellationChargeMinor !== undefined &&
        replay.cancellationChargeMinor !== undefined
      ) {
        assert(
          replay.cancellationChargeMinor === first.cancellationChargeMinor,
          "cancel.idempotent: duplicate cancel changed the cancellation charge",
        );
      }
    },
  },
  {
    name: "errors.classification",
    run: async (context) => {
      const offers = await runSearch(context);
      const valid = offers[0]!;
      const bogusOffer: SupplierOffer = {
        ...valid,
        rateKey: {
          token: `${context.prefix}-unknown-rate-key-${referenceTag()}`,
          expiresAt: new Date(context.now().getTime() + 60 * 60 * 1_000),
        },
      };
      const check = await capture(() => context.adapter.checkRate({ offer: bogusOffer }));
      if (check.ok) {
        assert(
          isRecord(check.value) && check.value.available === false,
          "errors.classification: unknown rate key must be unavailable or throw a definitive error",
        );
      } else {
        assertSupplierError(
          (check as { error: unknown }).error,
          "definitive",
          "unknown rate key on checkRate",
        );
      }
      await expectCategory(
        () =>
          context.adapter.book({
            offer: bogusOffer,
            guest: context.guest,
            clientReference: `${context.prefix}-bad-key-${referenceTag()}`,
          }),
        "definitive",
        "unknown rate key on book",
      );

      const missing = await context.adapter.getBooking({
        clientReference: `${context.prefix}-missing-${referenceTag()}`,
      });
      assert(
        missing === null,
        "errors.classification: getBooking for a missing reference must resolve to null",
      );

      const health = await context.adapter.healthCheck();
      assert(isRecord(health), "errors.classification: healthCheck must resolve to an object");
      assert(
        health.status === "ok" || health.status === "degraded" || health.status === "down",
        "errors.classification: healthCheck status is invalid",
      );
      assert(
        health.checkedAt instanceof Date && Number.isFinite(health.checkedAt.getTime()),
        "errors.classification: healthCheck.checkedAt must be a Date",
      );

      const content = await context.adapter.fetchContent({
        supplierHotelIds: [valid.hotelId],
      });
      assert(
        Array.isArray(content),
        "errors.classification: fetchContent must resolve to an array",
      );
      for (const [index, hotel] of content.entries()) {
        assert(
          isRecord(hotel) &&
            typeof hotel.supplierHotelId === "string" &&
            typeof hotel.name === "string",
          `errors.classification: content[${index}] shape is invalid`,
        );
      }
    },
  },
  {
    name: "errors.failure-profiles",
    run: async (context) => {
      const controls = requireControls(context);
      if (!controls.queueFailure) throw new SkipCheck();
      const offer = await quoteOffer(context);
      const searchRequest = context.searchRequest;

      await controls.queueFailure("searchAvailability", "retryable", {
        code: "mock_retryable_test",
        remaining: 1,
      });
      await expectCategory(
        () => context.adapter.searchAvailability(searchRequest),
        "retryable",
        "queued retryable search failure",
      );

      await controls.queueFailure("checkRate", "definitive", {
        code: "mock_definitive_test",
        remaining: 1,
      });
      await expectCategory(
        () => context.adapter.checkRate({ offer }),
        "definitive",
        "queued definitive checkRate failure",
      );

      const clientReference = `${context.prefix}-ambiguous-${referenceTag()}`;
      await controls.queueFailure("book", "ambiguous", {
        code: "mock_ambiguous_test",
        remaining: 1,
      });
      await expectCategory(
        () => context.adapter.book({ offer, guest: context.guest, clientReference }),
        "ambiguous",
        "queued ambiguous book failure",
      );
      const lookup = await context.adapter.getBooking({ clientReference });
      assert(
        lookup === null,
        "errors.failure-profiles: an ambiguous failure must not create a confirmed booking",
      );
    },
  },
  {
    name: "timeouts.operation-budgets",
    run: async (context) => {
      const measure = async (
        operation: SupplierOperation,
        action: () => Promise<unknown>,
      ): Promise<void> => {
        const start = Date.now();
        await action();
        const duration = Date.now() - start;
        assert(
          duration <= context.budgetsMs[operation],
          `timeouts.operation-budgets: ${operation} took ${duration}ms, budget is ${context.budgetsMs[operation]}ms`,
        );
      };

      let offer: SupplierOffer | undefined;
      let booking: SupplierBooking | undefined;
      await measure("searchAvailability", async () => {
        offer = await quoteOffer(context);
      });
      assert(offer, "timeouts.operation-budgets: setup quote failed");
      await measure("checkRate", async () => {
        const result = await context.adapter.checkRate({ offer: offer! });
        assert(isRecord(result) && result.available === true, "checkRate budget probe failed");
      });
      await measure("book", async () => {
        const result = await bookOffer(context, offer!, "budget");
        booking = result.booking;
      });
      assert(booking, "timeouts.operation-budgets: setup booking failed");
      await measure("getBooking", async () => {
        const result = await context.adapter.getBooking({
          clientReference: booking!.clientReference,
        });
        assert(result !== null, "getBooking budget probe returned null");
      });
      await measure("cancel", async () => {
        await context.adapter.cancel({ supplierReference: booking!.supplierReference });
      });
      await measure("fetchContent", async () => {
        await context.adapter.fetchContent({ supplierHotelIds: [offer!.hotelId] });
      });
      await measure("healthCheck", async () => {
        await context.adapter.healthCheck();
      });
    },
  },
  {
    name: "timeouts.abort-safety",
    run: async (context) => {
      const controls = requireControls(context);
      if (!controls.setLatency) throw new SkipCheck();
      const offer = await quoteOffer(context);
      const clientReference = `${context.prefix}-aborted-${referenceTag()}`;
      await controls.setLatency("book", 500);
      try {
        const start = Date.now();
        const error = await expectCategory(
          () =>
            context.adapter.book(
              { offer, guest: context.guest, clientReference },
              { signal: AbortSignal.timeout(25) },
            ),
          "ambiguous",
          "aborted book mutation",
        );
        const elapsed = Date.now() - start;
        assert(
          elapsed < 400,
          `timeouts.abort-safety: aborted book call took ${elapsed}ms instead of honouring the signal`,
        );
        assert(
          error instanceof SupplierAmbiguousError,
          "timeouts.abort-safety: aborted book must surface as SupplierAmbiguousError",
        );
      } finally {
        await controls.setLatency("book", 0);
      }
      const lookup = await context.adapter.getBooking({ clientReference });
      assert(
        lookup === null,
        "timeouts.abort-safety: an aborted book must not create a booking before the outcome is known",
      );
    },
  },
];

const defaultBudgets = (): Record<SupplierOperation, number> => ({
  ...DEFAULT_SUPPLIER_HTTP_OPERATION_TIMEOUTS,
});

/**
 * Runs the adapter-independent supplier conformance suite and returns per-check results. The
 * mock supplier passes every check; a broken adapter fails named checks instead of aborting the
 * run, so reports are easy to compare in CI or sandbox runs.
 */
export async function runSupplierConformance(
  adapter: SupplierAdapter,
  options: SupplierConformanceOptions = {},
): Promise<SupplierConformanceReport> {
  const controls =
    options.controls ?? (adapter instanceof ConfigurableMockSupplier ? adapter : undefined);
  const now = options.now ?? (() => new Date());
  const prefix = options.requestPrefix ?? `conformance-${referenceTag()}`;
  const baseSearch = options.searchRequest ?? defaultSearchRequest(now());
  const context: CheckContext = {
    adapter,
    controls,
    now,
    searchRequest: {
      ...baseSearch,
      occupancy: { ...baseSearch.occupancy },
    },
    budgetsMs: { ...defaultBudgets(), ...options.budgetsMs },
    prefix,
    guest: asSupplierGuest(prefix),
  };

  const checks: SupplierConformanceCheckResult[] = [];
  for (const definition of CHECK_DEFINITIONS) {
    if (!CHECK_NAMES.has(definition.name)) {
      throw new Error(`Unknown supplier conformance check "${definition.name}"`);
    }
    const start = Date.now();
    try {
      await controls?.reset?.();
      const outcome = await definition.run(context);
      const status = outcome === "skipped" ? "skipped" : "passed";
      checks.push({
        name: definition.name,
        status,
        durationMs: Date.now() - start,
        ...(status === "skipped" ? { detail: "adapter did not expose required controls" } : {}),
      });
    } catch (error) {
      if (error instanceof SkipCheck) {
        checks.push({
          name: definition.name,
          status: "skipped",
          durationMs: Date.now() - start,
          detail: "adapter did not expose required controls",
        });
        continue;
      }
      checks.push({
        name: definition.name,
        status: "failed",
        durationMs: Date.now() - start,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const passed = checks.filter((check) => check.status === "passed").length;
  const failed = checks.filter((check) => check.status === "failed").length;
  const skipped = checks.filter((check) => check.status === "skipped").length;
  return {
    adapterId: adapter.supplierId,
    checks,
    passed,
    failed,
    skipped,
    ok: failed === 0,
  };
}

export function formatSupplierConformanceReport(report: SupplierConformanceReport): string {
  const lines = [
    `Supplier conformance for ${report.adapterId}: ${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped`,
  ];
  for (const check of report.checks) {
    lines.push(`- [${check.status}] ${check.name}${check.detail ? `: ${check.detail}` : ""}`);
  }
  return lines.join("\n");
}

/** Throws a readable error listing every failed conformance check. */
export function assertSupplierConformance(report: SupplierConformanceReport): void {
  if (report.ok) return;
  const failed = report.checks
    .filter((check) => check.status === "failed")
    .map((check) => `${check.name}: ${check.detail ?? "failed"}`);
  throw new Error(
    `Supplier adapter "${report.adapterId}" failed ${report.failed} conformance check(s):\n${failed
      .map((line) => `- ${line}`)
      .join("\n")}`,
  );
}

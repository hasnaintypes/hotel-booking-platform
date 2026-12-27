import { describe, expect, it } from "vitest";
import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierRetryableError,
  type SupplierBookingLookup,
  type SupplierBookRequest,
  type SupplierError,
  type SupplierGuest,
  type SupplierOffer,
  type SupplierSearchRequest,
} from "../src/index.js";
import {
  ConfigurableMockSupplier,
  MOCK_FUTURE_SEARCH_DATES,
  type MockSupplierClock,
} from "../src/testing/index.js";

const DAY_MS = 24 * 60 * 60 * 1_000;
const FIXED_NOW = new Date("2027-01-10T09:00:00.000Z");

const createClock = (start = FIXED_NOW): MockSupplierClock & { advance(ms: number): void } => {
  let current = new Date(start);
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current = new Date(current.getTime() + ms);
    },
  };
};

const guest: SupplierGuest = {
  firstName: "Fixture Guest",
  lastName: "Fixture Guest",
  email: "fixture@example.invalid",
  phone: "+00000000000",
};

const searchRequest = (
  clock: MockSupplierClock,
  extra: Partial<SupplierSearchRequest> = {},
): SupplierSearchRequest => ({
  destination: "London",
  ...MOCK_FUTURE_SEARCH_DATES(clock),
  occupancy: { adultCount: 2, childCount: 0 },
  boardBasis: "breakfast",
  currency: "GBP",
  ...extra,
});

const captureError = async (action: () => Promise<unknown>): Promise<unknown> => {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the mock supplier call to throw");
};

const availableOffer = async (
  mock: ConfigurableMockSupplier,
  clock: MockSupplierClock,
  extra: Partial<SupplierSearchRequest> = {},
): Promise<SupplierOffer> => {
  const offers = await mock.searchAvailability(searchRequest(clock, extra));
  const quote = await mock.checkRate({ offer: offers[0]! });
  if (!quote.available) throw new Error("Expected the mock quote to be available");
  return quote.offer;
};

describe("ConfigurableMockSupplier", () => {
  it("implements the full supplier workflow with deterministic fake data", async () => {
    const clock = createClock();
    const mock = new ConfigurableMockSupplier({ supplierId: "mock-workflow", clock });
    const request = searchRequest(clock);

    const offers = await mock.searchAvailability(request);
    expect(offers).toHaveLength(2);
    expect(offers[0]).toMatchObject({
      supplierId: "mock-workflow",
      hotelId: "fake-hotel-1",
      checkIn: request.checkIn,
      checkOut: request.checkOut,
      boardBasis: "breakfast",
      price: { currency: "GBP", netAmountMinor: 24_000, taxesMinor: 2_400, feesMinor: 500 },
      metadata: { fake: true, mock: true },
    });
    expect(offers[0]!.expiresAt).toBeInstanceOf(Date);
    expect(offers[0]!.rateKey.expiresAt).toBeInstanceOf(Date);
    expect(offers[0]!.rateKey.expiresAt.getTime()).toBe(offers[0]!.expiresAt.getTime());
    expect(offers[0]!.expiresAt.getTime()).toBe(clock.now().getTime() + 15 * 60_000);
    expect(offers[1]!.hotelId).toBe("fake-hotel-2");

    const quote = await mock.checkRate({ offer: offers[0]! });
    expect(quote.available).toBe(true);
    if (!quote.available) throw new Error("Expected availability");
    expect(quote.offer.price).toEqual(offers[0]!.price);

    const bookRequest: SupplierBookRequest = {
      offer: quote.offer,
      guest,
      clientReference: "workflow-client-1",
    };
    const booking = await mock.book(bookRequest);
    expect(booking).toMatchObject({
      clientReference: "workflow-client-1",
      status: "confirmed",
      confirmationMode: "instant",
      metadata: { fake: true, mock: true },
    });
    expect(booking.supplierReference).toBe("fake-booking-mock-workflow-1");
    expect(booking.cancellationPolicy).toEqual(quote.offer.cancellationPolicy);

    const replay = await mock.book(bookRequest);
    expect(replay).toEqual(booking);
    expect(mock.listBookings()).toHaveLength(1);

    expect(await mock.getBooking({ clientReference: "workflow-client-1" })).toEqual(booking);
    expect(await mock.getBooking({ supplierReference: booking.supplierReference })).toEqual(
      booking,
    );
    expect(await mock.getBooking({ clientReference: "missing-client" })).toBeNull();

    const cancelled = await mock.cancel({ supplierReference: booking.supplierReference });
    expect(cancelled).toMatchObject({
      supplierReference: booking.supplierReference,
      status: "cancelled",
      cancellationChargeMinor: 0,
      currency: "GBP",
      metadata: { fake: true, mock: true },
    });
    expect(await mock.getBooking({ clientReference: "workflow-client-1" })).toMatchObject({
      status: "cancelled",
    });
    expect(await mock.cancel({ supplierReference: booking.supplierReference })).toEqual(cancelled);

    const content = await mock.fetchContent({ supplierHotelIds: ["fixture-hotel-1"] });
    expect(content).toHaveLength(1);
    expect(content[0]).toMatchObject({
      supplierHotelId: "fixture-hotel-1",
      name: "[FAKE] Mock Hotel fixture-hotel-1",
      metadata: { fake: true, mock: true },
    });
    expect(content[0]!.images).toEqual(["https://example.invalid/fake-hotel.jpg"]);

    const health = await mock.healthCheck();
    expect(health).toMatchObject({ status: "ok", latencyMs: 0 });
    expect(health.checkedAt).toBeInstanceOf(Date);
    expect(health.checkedAt.getTime()).toBe(clock.now().getTime());

    mock.reset();
    expect(mock.listBookings()).toEqual([]);
    expect(await mock.getBooking({ clientReference: "workflow-client-1" })).toBeNull();
  });

  it("supports price and availability drift plus expiring tokens", async () => {
    const clock = createClock();
    const mock = new ConfigurableMockSupplier({
      supplierId: "mock-drift",
      clock,
      tokenTtlMs: 60_000,
    });
    const offer = await availableOffer(mock, clock);
    const baseline = await mock.checkRate({ offer });
    if (!baseline.available) throw new Error("Expected availability");

    mock.driftNextQuote(1_500);
    const drifted = await mock.checkRate({ offer });
    if (!drifted.available) throw new Error("Expected drifted availability");
    expect(drifted.offer.price.netAmountMinor - baseline.offer.price.netAmountMinor).toBe(1_500);
    expect(drifted.offer.price.currency).toBe(baseline.offer.price.currency);

    const stable = await mock.checkRate({ offer });
    if (!stable.available) throw new Error("Expected stable availability");
    expect(stable.offer.price.netAmountMinor).toBe(drifted.offer.price.netAmountMinor);

    clock.advance(60_000);
    const expiredByClock = await captureError(() => mock.checkRate({ offer }));
    expect(expiredByClock).toBeInstanceOf(SupplierDefinitiveError);
    expect((expiredByClock as SupplierError).code).toBe("rate_key_expired");
    expect((expiredByClock as SupplierError).operation).toBe("checkRate");

    const expiryClock = createClock();
    const expiryMock = new ConfigurableMockSupplier({
      supplierId: "mock-expiring",
      clock: expiryClock,
    });
    const expiryOffer = await availableOffer(expiryMock, expiryClock);
    expiryMock.expireRateKeys();
    const expiredQuote = await captureError(() => expiryMock.checkRate({ offer: expiryOffer }));
    expect(expiredQuote).toBeInstanceOf(SupplierDefinitiveError);
    expect((expiredQuote as SupplierError).code).toBe("rate_key_expired");
    const expiredBook = await captureError(() =>
      expiryMock.book({ offer: expiryOffer, guest, clientReference: "expired-book" }),
    );
    expect(expiredBook).toBeInstanceOf(SupplierDefinitiveError);
    expect((expiredBook as SupplierError).code).toBe("rate_key_expired");

    const configClock = createClock();
    const configMock = new ConfigurableMockSupplier({
      supplierId: "mock-config-drift",
      clock: configClock,
      priceDrift: { netAmountDeltaMinor: 750 },
    });
    const configOffers = await configMock.searchAvailability(searchRequest(configClock));
    const firstQuote = await configMock.checkRate({ offer: configOffers[0]! });
    const secondQuote = await configMock.checkRate({ offer: configOffers[0]! });
    if (!firstQuote.available || !secondQuote.available) throw new Error("Expected availability");
    expect(firstQuote.offer.price.netAmountMinor).toBe(configOffers[0]!.price.netAmountMinor + 750);
    expect(secondQuote.offer.price.netAmountMinor).toBe(firstQuote.offer.price.netAmountMinor);

    const unavailableMock = new ConfigurableMockSupplier({
      supplierId: "mock-unavailable",
      clock: createClock(),
      priceDrift: { unavailable: true },
    });
    const unavailableOffers = await unavailableMock.searchAvailability(searchRequest(clock));
    await expect(unavailableMock.checkRate({ offer: unavailableOffers[0]! })).resolves.toEqual({
      available: false,
      reason: "Mock supplier reports no availability (FAKE)",
    });

    const unknownOffer: SupplierOffer = {
      ...offer,
      rateKey: {
        token: "not-a-real-rate-key",
        expiresAt: new Date(clock.now().getTime() + 60_000),
      },
    };
    const unknownKey = await captureError(() => mock.checkRate({ offer: unknownOffer }));
    expect(unknownKey).toBeInstanceOf(SupplierDefinitiveError);
    expect((unknownKey as SupplierError).code).toBe("invalid_rate_key");
  });

  it("supports on-request confirmation and maps cancellation policy charges", async () => {
    const clock = createClock();
    const onRequest = new ConfigurableMockSupplier({
      supplierId: "mock-on-request",
      clock,
      confirmationMode: "on_request",
      capabilities: { confirmationModes: ["on_request"] },
    });
    const offer = await availableOffer(onRequest, clock);
    expect(onRequest.capabilities.confirmationModes).toEqual(["on_request"]);
    const pending = await onRequest.book({ offer, guest, clientReference: "on-request-1" });
    expect(pending).toMatchObject({ status: "pending", confirmationMode: "on_request" });
    await expect(onRequest.getBooking({ clientReference: "on-request-1" })).resolves.toMatchObject({
      status: "pending",
    });

    const penaltyClock = createClock();
    const penaltyMock = new ConfigurableMockSupplier({
      supplierId: "mock-penalty",
      clock: penaltyClock,
    });
    const checkIn = new Date(penaltyClock.now().getTime() + DAY_MS).toISOString().slice(0, 10);
    const checkOut = new Date(penaltyClock.now().getTime() + 3 * DAY_MS).toISOString().slice(0, 10);
    const nearOffer = await availableOffer(penaltyMock, penaltyClock, { checkIn, checkOut });
    const total =
      nearOffer.price.netAmountMinor + nearOffer.price.taxesMinor + nearOffer.price.feesMinor;

    const percentBooking = await penaltyMock.book({
      offer: nearOffer,
      guest,
      clientReference: "penalty-percent",
    });
    const percentCancel = await penaltyMock.cancel({
      supplierReference: percentBooking.supplierReference,
    });
    expect(percentCancel).toMatchObject({
      status: "cancelled",
      cancellationChargeMinor: Math.round((total * 25) / 100),
      currency: "GBP",
    });

    const fullOffer: SupplierOffer = {
      ...nearOffer,
      cancellationPolicy: {
        version: 1,
        source: "supplier",
        freeCancelHoursBeforeArrival: 48,
        penalty: { type: "full" },
      },
    };
    const fullBooking = await penaltyMock.book({
      offer: fullOffer,
      guest,
      clientReference: "penalty-full",
    });
    const fullCancel = await penaltyMock.cancel({
      supplierReference: fullBooking.supplierReference,
    });
    expect(fullCancel.cancellationChargeMinor).toBe(total);

    const nightsOffer: SupplierOffer = {
      ...nearOffer,
      cancellationPolicy: {
        version: 1,
        source: "supplier",
        freeCancelHoursBeforeArrival: 48,
        penalty: { type: "nights", nights: 1 },
      },
    };
    const nightsBooking = await penaltyMock.book({
      offer: nightsOffer,
      guest,
      clientReference: "penalty-nights",
    });
    const nightsCancel = await penaltyMock.cancel({
      supplierReference: nightsBooking.supplierReference,
    });
    expect(nightsCancel.cancellationChargeMinor).toBe(
      Math.round(nearOffer.price.netAmountMinor / 2),
    );

    const freeBooking = await penaltyMock.book({
      offer: { ...nearOffer, checkIn: "2027-04-10", checkOut: "2027-04-12" },
      guest,
      clientReference: "penalty-free",
    });
    const freeCancel = await penaltyMock.cancel({
      supplierReference: freeBooking.supplierReference,
    });
    expect(freeCancel.cancellationChargeMinor).toBe(0);
  });

  it("queues typed failures, enforces rate limits and honours aborts", async () => {
    const clock = createClock();
    const mock = new ConfigurableMockSupplier({ supplierId: "mock-failure", clock });
    const request = searchRequest(clock);

    mock.queueFailure("searchAvailability", "retryable", {
      code: "search_busy",
      httpStatus: 429,
      retryAfterMs: 2_500,
      remaining: 2,
    });
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const error = await captureError(() => mock.searchAvailability(request));
      expect(error).toBeInstanceOf(SupplierRetryableError);
      expect(error).toMatchObject({
        category: "retryable",
        code: "search_busy",
        httpStatus: 429,
        retryAfterMs: 2_500,
        operation: "searchAvailability",
        supplierId: "mock-failure",
      });
    }
    const offers = await mock.searchAvailability(request);
    expect(offers).toHaveLength(2);

    mock.queueFailure("checkRate", "definitive", { code: "rate_rejected", httpStatus: 422 });
    const checkError = await captureError(() => mock.checkRate({ offer: offers[0]! }));
    expect(checkError).toBeInstanceOf(SupplierDefinitiveError);
    expect(checkError).toMatchObject({ code: "rate_rejected", httpStatus: 422 });

    mock.queueFailure("book", "ambiguous", { code: "book_timeout", message: "timed out" });
    const bookError = await captureError(() =>
      mock.book({ offer: offers[0]!, guest, clientReference: "failure-book" }),
    );
    expect(bookError).toBeInstanceOf(SupplierAmbiguousError);
    expect(bookError).toMatchObject({
      category: "ambiguous",
      code: "book_timeout",
      operation: "book",
    });
    expect(await mock.getBooking({ clientReference: "failure-book" })).toBeNull();

    const profiled = new ConfigurableMockSupplier({
      supplierId: "mock-profile",
      clock: createClock(),
      failureProfile: [
        { operation: "healthCheck", category: "retryable", code: "profile_down", times: 1 },
      ],
    });
    const profileError = await captureError(() => profiled.healthCheck());
    expect(profileError).toBeInstanceOf(SupplierRetryableError);
    expect((profileError as SupplierError).code).toBe("profile_down");
    expect((await profiled.healthCheck()).status).toBe("ok");
    profiled.reset();
    const profileAgain = await captureError(() => profiled.healthCheck());
    expect(profileAgain).toBeInstanceOf(SupplierRetryableError);

    const limitedClock = createClock();
    const limited = new ConfigurableMockSupplier({
      supplierId: "mock-limited",
      clock: limitedClock,
      rateLimit: { capacity: 2, refillPerSecond: 1 },
    });
    const limitedRequest = searchRequest(limitedClock);
    await limited.searchAvailability(limitedRequest);
    await limited.searchAvailability(limitedRequest);
    const limitedError = await captureError(() => limited.searchAvailability(limitedRequest));
    expect(limitedError).toBeInstanceOf(SupplierRetryableError);
    expect(limitedError).toMatchObject({ code: "rate_limited", httpStatus: 429 });
    expect((limitedError as SupplierError).retryAfterMs).toBeGreaterThan(0);
    limitedClock.advance(1_000);
    await expect(limited.searchAvailability(limitedRequest)).resolves.toHaveLength(2);

    const slowClock = createClock();
    const slow = new ConfigurableMockSupplier({
      supplierId: "mock-slow",
      clock: slowClock,
      latencyMs: { book: 400 },
    });
    const slowOffer = await availableOffer(slow, slowClock);
    const controller = new AbortController();
    const started = Date.now();
    const abortTimer = setTimeout(() => controller.abort(), 20);
    const abortError = await captureError(() =>
      slow.book(
        { offer: slowOffer, guest, clientReference: "aborted-book" },
        { signal: controller.signal },
      ),
    );
    clearTimeout(abortTimer);
    expect(abortError).toBeInstanceOf(SupplierAmbiguousError);
    expect((abortError as SupplierError).code).toBe("timeout_after_send");
    expect(Date.now() - started).toBeLessThan(350);
    expect(await slow.getBooking({ clientReference: "aborted-book" })).toBeNull();

    const preAborted = new AbortController();
    preAborted.abort();
    const safeAbort = await captureError(() =>
      slow.searchAvailability(searchRequest(slowClock), { signal: preAborted.signal }),
    );
    expect(safeAbort).toBeInstanceOf(SupplierRetryableError);
    expect((safeAbort as SupplierError).code).toBe("aborted");

    slow.setLatency("book", 0);
    await expect(slow.healthCheck()).resolves.toMatchObject({ status: "ok" });
  });

  it("validates inputs and reports configurable health and cancel status", async () => {
    const clock = createClock();
    const mock = new ConfigurableMockSupplier({
      supplierId: "mock-validation",
      clock,
      healthStatus: "degraded",
      cancelStatus: "pending",
    });
    const offers = await mock.searchAvailability(searchRequest(clock));

    const emptyReference = await captureError(() =>
      mock.book({ offer: offers[0]!, guest, clientReference: "   " }),
    );
    expect(emptyReference).toBeInstanceOf(SupplierDefinitiveError);
    expect((emptyReference as SupplierError).code).toBe("invalid_request");

    const missingCancel = await captureError(() =>
      mock.cancel({ supplierReference: "missing-booking" }),
    );
    expect(missingCancel).toBeInstanceOf(SupplierDefinitiveError);
    expect((missingCancel as SupplierError).code).toBe("booking_not_found");

    const invalidLookup = await captureError(() => mock.getBooking({} as SupplierBookingLookup));
    expect(invalidLookup).toBeInstanceOf(SupplierDefinitiveError);
    expect((invalidLookup as SupplierError).code).toBe("invalid_request");

    expect((await mock.healthCheck()).status).toBe("degraded");
    expect((await mock.healthCheck()).message).toContain("degraded");
    expect(await mock.fetchContent({ supplierHotelIds: [] })).toEqual([]);

    const booking = await mock.book({
      offer: offers[0]!,
      guest,
      clientReference: "pending-cancel",
    });
    const pendingCancel = await mock.cancel({ supplierReference: booking.supplierReference });
    expect(pendingCancel).toMatchObject({ status: "pending" });
    expect(pendingCancel.cancellationChargeMinor).toBeUndefined();
    expect(await mock.getBooking({ clientReference: "pending-cancel" })).toMatchObject({
      status: "confirmed",
    });
  });
});

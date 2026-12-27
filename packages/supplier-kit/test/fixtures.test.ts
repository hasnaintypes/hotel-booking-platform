import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierRetryableError,
  type SupplierBookRequest,
  type SupplierBookingLookup,
  type SupplierCancelRequest,
  type SupplierCheckRateRequest,
  type SupplierContentRequest,
  type SupplierError,
  type SupplierSearchRequest,
} from "../src/index.js";
import {
  SUPPLIER_FIXTURE_SCHEMA_VERSION,
  SupplierFixtureReplayAdapter,
  createSupplierFixtureFile,
  createSupplierFixtureRecord,
  parseSupplierFixtureFile,
  sanitizeSupplierFixtureValue,
  type SupplierFixtureFile,
  type SupplierFixtureReplayAdapterOptions,
} from "../src/testing/index.js";

const SAMPLE_FIXTURE_PATH = fileURLToPath(
  new URL("../fixtures/sample-recorded.sanitized.json", import.meta.url),
);

const loadSampleFixture = (): SupplierFixtureFile => {
  const raw = JSON.parse(readFileSync(SAMPLE_FIXTURE_PATH, "utf8")) as unknown;
  return parseSupplierFixtureFile(raw);
};

const record = (fixture: SupplierFixtureFile, id: string) => {
  const found = fixture.records.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`Missing fixture record ${id}`);
  return found;
};

const captureError = async (action: () => Promise<unknown>): Promise<unknown> => {
  try {
    await action();
  } catch (error) {
    return error;
  }
  throw new Error("Expected the fixture replay call to throw");
};

describe("supplier fixture sanitization", () => {
  it("deeply redacts secrets and PII while preserving structure and non-sensitive values", () => {
    const sanitized = sanitizeSupplierFixtureValue({
      Authorization: "Bearer real-token",
      email: "real.guest@example.com",
      guest: {
        firstName: "Real",
        lastName: "Person",
        phone: "+447700900123",
        email: "real.guest@example.com",
      },
      rateKey: {
        token: "real-opaque-rate-key",
        expiresAt: new Date("2027-01-01T00:00:00.000Z"),
      },
      password: "hunter2",
      cardNumber: "4111111111111111",
      cookie: "session=abc",
      nested: [
        {
          apiKey: "sk_live_secret",
          address: "10 Downing Street",
          note: "keep me",
        },
      ],
      stay: { checkIn: "2027-03-10", nights: 2, breakfast: true },
    }) as Record<string, unknown>;

    expect(sanitized.Authorization).toBe("fixture-redacted-token");
    expect(sanitized.email).toBe("fixture@example.invalid");
    expect(sanitized.guest).toEqual({
      firstName: "Fixture Guest",
      lastName: "Fixture Guest",
      phone: "+00000000000",
      email: "fixture@example.invalid",
    });
    expect(sanitized.rateKey).toEqual({
      token: "fixture-redacted-token",
      expiresAt: "2027-01-01T00:00:00.000Z",
    });
    expect(sanitized.password).toBe("[REDACTED_SECRET]");
    expect(sanitized.cardNumber).toBe("[REDACTED_SECRET]");
    expect(sanitized.cookie).toBe("fixture-redacted-token");
    expect(sanitized.nested).toEqual([
      {
        apiKey: "[REDACTED_SECRET]",
        address: "1 Fixture Street, Testville",
        note: "keep me",
      },
    ]);
    expect(sanitized.stay).toEqual({ checkIn: "2027-03-10", nights: 2, breakfast: true });

    const serialized = JSON.stringify(sanitized);
    for (const secret of [
      "Bearer real-token",
      "real.guest@example.com",
      "Real",
      "Person",
      "+447700900123",
      "real-opaque-rate-key",
      "hunter2",
      "4111111111111111",
      "sk_live_secret",
      "10 Downing Street",
      "session=abc",
    ]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("supports custom placeholders", () => {
    const sanitized = sanitizeSupplierFixtureValue(
      { email: "a@b.test", rateKey: { token: "secret", expiresAt: "2027-01-01T00:00:00.000Z" } },
      {
        placeholderEmail: "redacted@example.invalid",
        placeholderToken: "redacted-token",
      },
    );
    expect(sanitized).toEqual({
      email: "redacted@example.invalid",
      rateKey: { token: "redacted-token", expiresAt: "2027-01-01T00:00:00.000Z" },
    });
  });
});

describe("supplier fixture files", () => {
  it("creates clearly fake sanitized fixture files and rejects invalid records", () => {
    const file = createSupplierFixtureFile({
      supplierId: "fixture-supplier",
      environment: "sandbox",
      recordedAt: "2027-02-01T00:00:00.000Z",
      source: "unit test",
      records: [
        {
          id: "search-1",
          name: "Search",
          operation: "searchAvailability",
          request: { destination: "London", email: "real@example.com" },
          response: [{ rateKey: { token: "real-token", expiresAt: "2027-03-01T00:00:00.000Z" } }],
        },
      ],
    });

    expect(file).toMatchObject({
      kind: "supplier-fixture",
      schemaVersion: SUPPLIER_FIXTURE_SCHEMA_VERSION,
      fake: true,
      supplierId: "fixture-supplier",
      environment: "sandbox",
      recordedAt: "2027-02-01T00:00:00.000Z",
      source: "unit test",
    });
    expect(JSON.stringify(file)).not.toContain("real@example.com");
    expect(JSON.stringify(file)).not.toContain("real-token");
    expect(file.records[0]!.request).toEqual({
      destination: "London",
      email: "fixture@example.invalid",
    });

    expect(() =>
      createSupplierFixtureRecord({
        id: "",
        name: "Bad",
        operation: "searchAvailability",
        request: {},
        response: [],
      }),
    ).toThrow(/id is required/);
    expect(() =>
      createSupplierFixtureRecord({
        id: "bad-op",
        name: "Bad",
        operation: "unknownOperation" as never,
        request: {},
        response: [],
      }),
    ).toThrow(/Unknown supplier fixture operation/);
    expect(() =>
      createSupplierFixtureRecord({
        id: "no-result",
        name: "Bad",
        operation: "searchAvailability",
        request: {},
      }),
    ).toThrow(/either a response or an error/);
    expect(() =>
      createSupplierFixtureFile({
        supplierId: "fixture-supplier",
        environment: "sandbox",
        source: "duplicate test",
        records: [
          {
            id: "same",
            name: "One",
            operation: "healthCheck",
            request: {},
            response: { status: "ok" },
          },
          {
            id: "same",
            name: "Two",
            operation: "healthCheck",
            request: {},
            response: { status: "ok" },
          },
        ],
      }),
    ).toThrow(/Duplicate fixture record id/);
  });

  it("validates fixture files and forces sanitization when parsing", () => {
    const base: SupplierFixtureFile = {
      kind: "supplier-fixture",
      schemaVersion: 1,
      fake: true,
      supplierId: "fixture-supplier",
      environment: "sandbox",
      recordedAt: "2027-02-01T00:00:00.000Z",
      source: "unit test",
      records: [
        {
          id: "health",
          name: "Health",
          operation: "healthCheck",
          request: {},
          response: { status: "ok", checkedAt: "2027-02-01T00:00:00.000Z" },
        },
      ],
    };

    const parsed = parseSupplierFixtureFile({
      ...base,
      records: [
        {
          ...base.records[0],
          request: { authorization: "Bearer real-secret", email: "real@example.com" },
        },
      ],
    });
    expect(parsed.fake).toBe(true);
    expect(parsed.records[0]!.request).toEqual({
      authorization: "fixture-redacted-token",
      email: "fixture@example.invalid",
    });

    const invalidInputs: Array<[unknown, RegExp]> = [
      [null, /JSON object/],
      [[], /JSON object/],
      [{ ...base, kind: "other" }, /kind "supplier-fixture"/],
      [{ ...base, schemaVersion: 2 }, /Unsupported supplier fixture schemaVersion/],
      [{ ...base, fake: false }, /must declare fake: true/],
      [{ ...base, supplierId: " " }, /needs a supplierId/],
      [{ ...base, environment: "staging" }, /valid environment/],
      [{ ...base, recordedAt: "not-a-date" }, /ISO recordedAt/],
      [{ ...base, source: "" }, /needs a source/],
      [{ ...base, records: "none" }, /records array/],
      [{ ...base, records: [{}] }, /Each fixture record must be an object/],
      [{ ...base, records: [{ ...base.records[0], id: "" }] }, /Each fixture record needs an id/],
      [
        {
          ...base,
          records: [base.records[0], { ...base.records[0] }],
        },
        /Duplicate fixture record id/,
      ],
      [{ ...base, records: [{ ...base.records[0], operation: "nope" }] }, /unknown operation/],
      [
        {
          ...base,
          records: [{ ...base.records[0], response: undefined, error: undefined }],
        },
        /needs a response or an error/,
      ],
      [
        {
          ...base,
          records: [
            {
              ...base.records[0],
              response: undefined,
              error: { category: "weird", code: "x", message: "x" },
            },
          ],
        },
        /invalid error category/,
      ],
      [
        {
          ...base,
          records: [
            {
              ...base.records[0],
              response: undefined,
              error: { category: "definitive", code: "", message: "x" },
            },
          ],
        },
        /error needs a code/,
      ],
      [
        {
          ...base,
          records: [
            {
              ...base.records[0],
              response: undefined,
              error: { category: "definitive", code: "x", message: 5 },
            },
          ],
        },
        /error needs a message/,
      ],
    ];
    for (const [input, pattern] of invalidInputs) {
      expect(() => parseSupplierFixtureFile(input)).toThrow(pattern);
    }
  });

  it("parses the committed sample fixture as clearly fake and sanitized", () => {
    const fixture = loadSampleFixture();
    expect(fixture.kind).toBe("supplier-fixture");
    expect(fixture.schemaVersion).toBe(SUPPLIER_FIXTURE_SCHEMA_VERSION);
    expect(fixture.fake).toBe(true);
    expect(fixture.supplierId).toBe("fixture-supplier");
    expect(fixture.records).toHaveLength(8);

    const operations = new Set(fixture.records.map((entry) => entry.operation));
    expect([...operations].sort()).toEqual(
      [
        "book",
        "cancel",
        "checkRate",
        "fetchContent",
        "getBooking",
        "healthCheck",
        "searchAvailability",
      ].sort(),
    );

    const serialized = JSON.stringify(fixture);
    expect(serialized).toContain("[FAKE]");
    expect(serialized).not.toMatch(/[A-Z0-9._%+-]+@(?!example\.invalid)[A-Z0-9.-]+\.[A-Z]{2,}/i);
    expect(serialized).not.toMatch(/Bearer\s+[A-Za-z0-9._-]+/);
    expect(record(fixture, "search-london-2-nights").response).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metadata: { fake: true, fixture: "sample-recorded.sanitized" },
        }),
      ]),
    );
  });
});

describe("SupplierFixtureReplayAdapter", () => {
  it("replays every operation, revives dates and reconstructs typed errors", async () => {
    const fixture = loadSampleFixture();
    const replay = new SupplierFixtureReplayAdapter({ fixture });
    expect(replay.capabilities.operations).toEqual(
      expect.arrayContaining([
        "searchAvailability",
        "checkRate",
        "book",
        "cancel",
        "getBooking",
        "fetchContent",
        "healthCheck",
      ]),
    );
    expect(replay.remaining()).toHaveLength(8);

    const searchRequest = record(fixture, "search-london-2-nights")
      .request as SupplierSearchRequest;
    const offers = await replay.searchAvailability(searchRequest);
    expect(offers).toHaveLength(1);
    const offer = offers[0]!;
    expect(offer.expiresAt).toBeInstanceOf(Date);
    expect(offer.rateKey.expiresAt).toBeInstanceOf(Date);
    expect(offer.rateKey.expiresAt.toISOString()).toBe("2027-03-01T10:00:00.000Z");
    expect(offer.metadata).toEqual({ fake: true, fixture: "sample-recorded.sanitized" });

    const freshCheck = await replay.checkRate({ offer });
    expect(freshCheck.available).toBe(true);
    if (!freshCheck.available) throw new Error("Expected recorded availability");
    expect(freshCheck.offer.expiresAt).toBeInstanceOf(Date);
    expect(freshCheck.offer.rateKey.expiresAt).toBeInstanceOf(Date);

    const expiredRequest = record(fixture, "check-rate-expired")
      .request as SupplierCheckRateRequest;
    const expiredError = await captureError(() => replay.checkRate(expiredRequest));
    expect(expiredError).toBeInstanceOf(SupplierDefinitiveError);
    expect(expiredError).toMatchObject({
      code: "rate_key_expired",
      httpStatus: 422,
      operation: "checkRate",
      supplierId: "fixture-supplier",
    });

    const bookRequest = record(fixture, "book-instant-confirmation").request as SupplierBookRequest;
    const booking = await replay.book(bookRequest);
    expect(booking).toMatchObject({
      supplierReference: "fixture-booking-1",
      clientReference: "fixture-client-1",
      status: "confirmed",
      confirmationMode: "instant",
    });

    const lookupRequest = record(fixture, "get-booking-after-cancel")
      .request as SupplierBookingLookup;
    await expect(replay.getBooking(lookupRequest)).resolves.toMatchObject({
      status: "cancelled",
    });

    const cancelRequest = record(fixture, "cancel-booking-free-window")
      .request as SupplierCancelRequest;
    await expect(replay.cancel(cancelRequest)).resolves.toMatchObject({
      supplierReference: "fixture-booking-1",
      status: "cancelled",
      cancellationChargeMinor: 0,
      currency: "GBP",
    });

    const contentRequest = record(fixture, "fetch-content").request as SupplierContentRequest;
    await expect(replay.fetchContent(contentRequest)).resolves.toEqual([
      expect.objectContaining({
        supplierHotelId: "fixture-hotel-1",
        name: "[FAKE] Fixture Hotel",
        metadata: { fake: true },
      }),
    ]);

    const health = await replay.healthCheck();
    expect(health.status).toBe("ok");
    expect(health.checkedAt).toBeInstanceOf(Date);
    expect(health.checkedAt.toISOString()).toBe("2027-03-01T10:00:00.000Z");

    expect(replay.remaining()).toEqual([]);
    const exhausted = await captureError(() => replay.healthCheck());
    expect(exhausted).toBeInstanceOf(SupplierDefinitiveError);
    expect((exhausted as SupplierError).code).toBe("fixture_not_found");

    replay.reset();
    expect(replay.remaining()).toHaveLength(8);
    await expect(replay.healthCheck()).resolves.toMatchObject({ status: "ok" });
    expect(replay.remaining()).toHaveLength(7);
  });

  it("rejects mismatched requests without consuming records", async () => {
    const fixture = loadSampleFixture();
    const replay = new SupplierFixtureReplayAdapter({ fixture });
    const mismatch = await captureError(() =>
      replay.searchAvailability({
        destination: "Paris",
        checkIn: "2027-03-10",
        checkOut: "2027-03-12",
        occupancy: { adultCount: 2, childCount: 0 },
        boardBasis: "breakfast",
        currency: "GBP",
      }),
    );
    expect(mismatch).toBeInstanceOf(SupplierDefinitiveError);
    expect((mismatch as SupplierError).code).toBe("fixture_not_found");
    expect(replay.remaining()).toHaveLength(8);

    const loose = new SupplierFixtureReplayAdapter({ fixture, matchRequests: false });
    await expect(
      loose.searchAvailability({
        destination: "Paris",
        checkIn: "2027-03-10",
        checkOut: "2027-03-12",
        occupancy: { adultCount: 2, childCount: 0 },
      }),
    ).resolves.toHaveLength(1);
    expect(loose.remaining()).toHaveLength(7);
  });

  it("reconstructs retryable and ambiguous fixture errors", async () => {
    const fixture = parseSupplierFixtureFile({
      kind: "supplier-fixture",
      schemaVersion: 1,
      fake: true,
      supplierId: "fixture-errors",
      environment: "sandbox",
      recordedAt: "2027-02-01T00:00:00.000Z",
      source: "unit test",
      records: [
        {
          id: "retryable",
          name: "Retryable error",
          operation: "searchAvailability",
          request: { destination: "Retry" },
          error: {
            category: "retryable",
            code: "rate_limited",
            message: "Slow down",
            httpStatus: 429,
            retryAfterMs: 1_000,
          },
        },
        {
          id: "ambiguous",
          name: "Ambiguous error",
          operation: "book",
          request: { destination: "Ambiguous" },
          error: {
            category: "ambiguous",
            code: "timeout_after_send",
            message: "Timed out after send",
          },
        },
      ],
    });
    const replay = new SupplierFixtureReplayAdapter({ fixture });
    const retryable = await captureError(() =>
      replay.searchAvailability({
        destination: "Retry",
        checkIn: "2027-03-10",
        checkOut: "2027-03-12",
        occupancy: { adultCount: 2, childCount: 0 },
      }),
    );
    expect(retryable).toBeInstanceOf(SupplierRetryableError);
    expect(retryable).toMatchObject({
      code: "rate_limited",
      httpStatus: 429,
      retryAfterMs: 1_000,
      operation: "searchAvailability",
    });

    const ambiguous = await captureError(() =>
      replay.book({
        destination: "Ambiguous",
      } as unknown as SupplierBookRequest),
    );
    expect(ambiguous).toBeInstanceOf(SupplierAmbiguousError);
    expect(ambiguous).toMatchObject({
      code: "timeout_after_send",
      operation: "book",
      supplierId: "fixture-errors",
    });
  });

  it("requires a parsed, clearly fake fixture file", () => {
    const options = {
      fixture: {
        kind: "supplier-fixture",
        schemaVersion: 1,
        fake: false,
      },
    } as unknown as SupplierFixtureReplayAdapterOptions;
    expect(() => new SupplierFixtureReplayAdapter(options)).toThrow(
      /requires a parsed, sanitized supplier fixture file/,
    );
  });
});

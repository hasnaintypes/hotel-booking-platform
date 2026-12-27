import {
  SupplierAmbiguousError,
  SupplierDefinitiveError,
  SupplierRetryableError,
} from "../errors.js";
import type {
  SupplierAdapter,
  SupplierBooking,
  SupplierBookRequest,
  SupplierBookingLookup,
  SupplierCallContext,
  SupplierCancelRequest,
  SupplierCancelResult,
  SupplierCapabilities,
  SupplierCheckRateRequest,
  SupplierCheckRateResult,
  SupplierContentRequest,
  SupplierHealth,
  SupplierHotelContent,
  SupplierOffer,
  SupplierSearchRequest,
} from "../types.js";
import type { SupplierFixtureFile, SupplierFixtureRecord } from "./fixtures.js";

export type SupplierFixtureReplayAdapterOptions = {
  readonly fixture: SupplierFixtureFile;
  readonly supplierId?: string;
  readonly capabilities?: SupplierCapabilities;
  /** Defaults to `true`: the request must match the sanitized recorded request. */
  readonly matchRequests?: boolean;
};

const canonical = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value === "object" && value !== null) {
    const source = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) {
      if (source[key] !== undefined) result[key] = canonical(source[key]);
    }
    return result;
  }
  return value;
};

const sameValue = (left: unknown, right: unknown): boolean =>
  JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));

const reviveOffer = (raw: unknown): SupplierOffer => {
  const offer = structuredClone(raw) as unknown as {
    [key: string]: unknown;
    expiresAt: Date | string;
    rateKey: { token: string; expiresAt: Date | string };
  };
  if (typeof offer.expiresAt === "string") {
    offer.expiresAt = new Date(offer.expiresAt);
  }
  if (offer.rateKey && typeof offer.rateKey.expiresAt === "string") {
    offer.rateKey = { ...offer.rateKey, expiresAt: new Date(offer.rateKey.expiresAt) };
  }
  return offer as unknown as SupplierOffer;
};

const reviveResponse = (operation: string, raw: unknown): unknown => {
  const value = structuredClone(raw);
  if (operation === "searchAvailability" && Array.isArray(value)) {
    return value.map(reviveOffer);
  }
  if (operation === "checkRate" && typeof value === "object" && value !== null) {
    const result = value as SupplierCheckRateResult;
    if (result.available && "offer" in result) {
      return { available: true, offer: reviveOffer(result.offer) };
    }
  }
  if (operation === "healthCheck" && typeof value === "object" && value !== null) {
    const health = value as Omit<SupplierHealth, "checkedAt"> & { checkedAt: Date | string };
    if (typeof health.checkedAt === "string") {
      return { ...health, checkedAt: new Date(health.checkedAt) };
    }
  }
  return value;
};

/**
 * Replays sanitized recorded supplier fixtures through the normal `SupplierAdapter` contract. Each
 * record is consumed once per reset; a matching call that has no remaining record fails with a
 * definitive `fixture_not_found` error rather than silently hitting a live supplier.
 */
export class SupplierFixtureReplayAdapter implements SupplierAdapter {
  readonly supplierId: string;
  readonly capabilities: SupplierCapabilities;
  private readonly fixture: SupplierFixtureFile;
  private readonly matchRequests: boolean;
  private readonly consumed = new Set<string>();

  constructor(options: SupplierFixtureReplayAdapterOptions) {
    if (options.fixture.kind !== "supplier-fixture" || options.fixture.fake !== true) {
      throw new Error("Fixture replay requires a parsed, sanitized supplier fixture file");
    }
    this.fixture = options.fixture;
    this.supplierId = options.supplierId ?? options.fixture.supplierId;
    this.matchRequests = options.matchRequests ?? true;
    const operations = new Set(options.fixture.records.map((record) => record.operation));
    this.capabilities = options.capabilities ?? {
      operations: [...operations],
      markets: ["GB"],
      currencies: ["GBP"],
      confirmationModes: ["instant", "on_request"],
    };
  }

  reset(): void {
    this.consumed.clear();
  }

  remaining(): readonly SupplierFixtureRecord[] {
    return this.fixture.records.filter((record) => !this.consumed.has(record.id));
  }

  private take(operation: SupplierFixtureRecord["operation"], request: unknown): unknown {
    const record = this.fixture.records.find(
      (candidate) =>
        !this.consumed.has(candidate.id) &&
        candidate.operation === operation &&
        (operation === "healthCheck" ||
          !this.matchRequests ||
          sameValue(candidate.request, request)),
    );
    if (!record) {
      throw new SupplierDefinitiveError(
        `No recorded fixture remains for ${operation} with the supplied request`,
        {
          operation,
          supplierId: this.supplierId,
          code: "fixture_not_found",
          httpStatus: 404,
        },
      );
    }
    this.consumed.add(record.id);
    if (record.error) {
      const options = {
        operation,
        supplierId: this.supplierId,
        code: record.error.code,
        ...(record.error.httpStatus === undefined ? {} : { httpStatus: record.error.httpStatus }),
        ...(record.error.retryAfterMs === undefined
          ? {}
          : { retryAfterMs: record.error.retryAfterMs }),
      };
      if (record.error.category === "definitive") {
        throw new SupplierDefinitiveError(record.error.message, options);
      }
      if (record.error.category === "retryable") {
        throw new SupplierRetryableError(record.error.message, options);
      }
      throw new SupplierAmbiguousError(record.error.message, options);
    }
    return reviveResponse(operation, record.response);
  }

  async searchAvailability(
    request: SupplierSearchRequest,
    _context?: SupplierCallContext,
  ): Promise<readonly SupplierOffer[]> {
    return this.take("searchAvailability", request) as readonly SupplierOffer[];
  }

  async checkRate(
    request: SupplierCheckRateRequest,
    _context?: SupplierCallContext,
  ): Promise<SupplierCheckRateResult> {
    return this.take("checkRate", request) as SupplierCheckRateResult;
  }

  async book(
    request: SupplierBookRequest,
    _context?: SupplierCallContext,
  ): Promise<SupplierBooking> {
    return this.take("book", request) as SupplierBooking;
  }

  async cancel(
    request: SupplierCancelRequest,
    _context?: SupplierCallContext,
  ): Promise<SupplierCancelResult> {
    return this.take("cancel", request) as SupplierCancelResult;
  }

  async getBooking(
    request: SupplierBookingLookup,
    _context?: SupplierCallContext,
  ): Promise<SupplierBooking | null> {
    return this.take("getBooking", request) as SupplierBooking | null;
  }

  async fetchContent(
    request: SupplierContentRequest,
    _context?: SupplierCallContext,
  ): Promise<readonly SupplierHotelContent[]> {
    return this.take("fetchContent", request) as readonly SupplierHotelContent[];
  }

  async healthCheck(_context?: SupplierCallContext): Promise<SupplierHealth> {
    return this.take("healthCheck", undefined) as SupplierHealth;
  }
}

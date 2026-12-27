import { describe, expect, it } from "vitest";
import type {
  SupplierAdapter,
  SupplierBookRequest,
  SupplierBooking,
  SupplierCallContext,
  SupplierCheckRateRequest,
  SupplierCheckRateResult,
} from "../src/index.js";
import {
  ConfigurableMockSupplier,
  SUPPLIER_CONFORMANCE_CHECKS,
  assertSupplierConformance,
  formatSupplierConformanceReport,
  runSupplierConformance,
  type MockSupplierClock,
} from "../src/testing/index.js";

const FIXED_NOW = new Date("2027-01-10T09:00:00.000Z");

const fixedClock = (): MockSupplierClock => ({
  now: () => new Date(FIXED_NOW),
});

const wrap = (
  base: ConfigurableMockSupplier,
  overrides: Partial<SupplierAdapter>,
): SupplierAdapter => {
  const adapter: SupplierAdapter = {
    supplierId: base.supplierId,
    capabilities: base.capabilities,
    searchAvailability: (request, context) => base.searchAvailability(request, context),
    checkRate: (request, context) => base.checkRate(request, context),
    book: (request, context) => base.book(request, context),
    cancel: (request, context) => base.cancel(request, context),
    getBooking: (request, context) => base.getBooking(request, context),
    fetchContent: (request, context) => base.fetchContent(request, context),
    healthCheck: (context) => base.healthCheck(context),
  };
  return Object.assign(adapter, overrides);
};

const failedCheckNames = (report: Awaited<ReturnType<typeof runSupplierConformance>>) =>
  report.checks.filter((check) => check.status === "failed").map((check) => check.name);

describe("supplier adapter conformance suite", () => {
  it("passes the entire conformance suite with the configurable mock supplier", async () => {
    const clock = fixedClock();
    const mock = new ConfigurableMockSupplier({
      supplierId: "mock-conformance",
      clock,
    });
    const report = await runSupplierConformance(mock, {
      now: clock.now,
      requestPrefix: "conformance",
    });

    expect(report.ok).toBe(true);
    expect(report.adapterId).toBe("mock-conformance");
    expect(report.checks).toHaveLength(SUPPLIER_CONFORMANCE_CHECKS.length);
    expect(report.checks.every((check) => check.status === "passed")).toBe(true);
    expect(report).toMatchObject({
      passed: SUPPLIER_CONFORMANCE_CHECKS.length,
      failed: 0,
      skipped: 0,
    });
    expect(() => assertSupplierConformance(report)).not.toThrow();

    const formatted = formatSupplierConformanceReport(report);
    expect(formatted).toContain("mock-conformance");
    expect(formatted).toContain(`${SUPPLIER_CONFORMANCE_CHECKS.length} passed`);
    expect(formatted).toContain("[passed] quote.price-drift");
  });

  it("fails a stale-quote adapter on quote.price-drift only", async () => {
    const clock = fixedClock();
    const base = new ConfigurableMockSupplier({ supplierId: "stale-quote", clock });
    const stale = wrap(base, {
      checkRate: async (
        request: SupplierCheckRateRequest,
        context?: SupplierCallContext,
      ): Promise<SupplierCheckRateResult> => {
        const result = await base.checkRate(request, context);
        if (!result.available) return result;
        return {
          available: true,
          offer: {
            ...result.offer,
            price: {
              ...result.offer.price,
              netAmountMinor: request.offer.price.netAmountMinor,
            },
          },
        };
      },
    });

    const report = await runSupplierConformance(stale, {
      controls: base,
      now: clock.now,
      requestPrefix: "stale",
    });
    expect(report.ok).toBe(false);
    expect(failedCheckNames(report)).toEqual(["quote.price-drift"]);
    expect(() => assertSupplierConformance(report)).toThrow(/quote\.price-drift/);
    expect(formatSupplierConformanceReport(report)).toContain("[failed] quote.price-drift");
  });

  it("fails a non-idempotent book adapter on book.idempotent-client-reference only", async () => {
    const clock = fixedClock();
    const base = new ConfigurableMockSupplier({ supplierId: "duplicate-book", clock });
    const seen = new Set<string>();
    const nonIdempotent = wrap(base, {
      book: async (
        request: SupplierBookRequest,
        context?: SupplierCallContext,
      ): Promise<SupplierBooking> => {
        const booking = await base.book(request, context);
        if (seen.has(request.clientReference)) {
          return { ...booking, supplierReference: `${booking.supplierReference}-duplicate` };
        }
        seen.add(request.clientReference);
        return booking;
      },
    });

    const report = await runSupplierConformance(nonIdempotent, {
      controls: base,
      now: clock.now,
      requestPrefix: "duplicate",
    });
    expect(report.ok).toBe(false);
    expect(failedCheckNames(report)).toEqual(["book.idempotent-client-reference"]);
    expect(
      report.checks.find((check) => check.name === "book.idempotent-client-reference")?.detail,
    ).toContain("same supplierReference");
  });

  it("fails an adapter that throws untyped errors on errors.classification only", async () => {
    const clock = fixedClock();
    const base = new ConfigurableMockSupplier({ supplierId: "plain-error", clock });
    const plainError = wrap(base, {
      checkRate: async (
        request: SupplierCheckRateRequest,
        context?: SupplierCallContext,
      ): Promise<SupplierCheckRateResult> => {
        if (request.offer.rateKey.token.includes("unknown-rate-key")) {
          throw new Error("rate key not found");
        }
        return base.checkRate(request, context);
      },
    });

    const report = await runSupplierConformance(plainError, {
      controls: base,
      now: clock.now,
      requestPrefix: "plain",
    });
    expect(report.ok).toBe(false);
    expect(failedCheckNames(report)).toEqual(["errors.classification"]);
    expect(report.checks.find((check) => check.name === "errors.classification")?.detail).toContain(
      "expected a SupplierError",
    );
  });

  it("fails an adapter with invalid advertised capabilities on contract.adapter-shape only", async () => {
    const clock = fixedClock();
    const base = new ConfigurableMockSupplier({ supplierId: "bad-capabilities", clock });
    const badCapabilities = wrap(base, {
      capabilities: { ...base.capabilities, currencies: [] },
    });

    const report = await runSupplierConformance(badCapabilities, {
      controls: base,
      now: clock.now,
      requestPrefix: "caps",
    });
    expect(report.ok).toBe(false);
    expect(failedCheckNames(report)).toEqual(["contract.adapter-shape"]);
  });

  it("skips control-dependent checks for adapters without conformance controls", async () => {
    const clock = fixedClock();
    const base = new ConfigurableMockSupplier({ supplierId: "no-controls", clock });
    const adapter = wrap(base, {});
    const report = await runSupplierConformance(adapter, {
      now: clock.now,
      requestPrefix: "no-controls",
    });

    expect(report.ok).toBe(true);
    expect(report.failed).toBe(0);
    expect(report.skipped).toBe(4);
    expect(
      report.checks.filter((check) => check.status === "skipped").map((check) => check.name),
    ).toEqual([
      "quote.price-drift",
      "quote.expiring-token",
      "errors.failure-profiles",
      "timeouts.abort-safety",
    ]);
    expect(() => assertSupplierConformance(report)).not.toThrow();
    expect(formatSupplierConformanceReport(report)).toContain("failed 0");
  });
});

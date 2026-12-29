import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PRICING_DISPLAY_POLICY,
  DEFAULT_PRICING_ROUNDING_POLICY,
  PRICING_SNAPSHOT_VERSION,
  PricingRuleError,
  applyPricingRule,
  quoteSupplierPrice,
  validatePricingRule,
  type PricingRule,
} from "../src/index.js";

const computedAt = "2026-06-01T12:00:00.000Z";

const rule = (overrides: Partial<PricingRule> = {}): PricingRule => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Default market markup",
  scope: "market",
  scopeValue: "UK",
  kind: "percent",
  priority: 10,
  currencyCode: "GBP",
  percentBps: 1_000,
  fixedMinor: null,
  tiers: [],
  rounding: DEFAULT_PRICING_ROUNDING_POLICY,
  displayPolicy: DEFAULT_PRICING_DISPLAY_POLICY,
  allowNegativeMargin: false,
  enabled: true,
  validFrom: null,
  validUntil: null,
  ...overrides,
});

const quote = (overrides: Partial<Parameters<typeof quoteSupplierPrice>[0]> = {}) =>
  quoteSupplierPrice({
    currency: "GBP",
    netAmountMinor: 10_000,
    taxesMinor: 2_000,
    feesMinor: 500,
    checkIn: "2026-07-01",
    checkOut: "2026-07-03",
    computedAt,
    rules: [rule()],
    context: { market: "UK" },
    ...overrides,
  });

describe("pricing rule validation", () => {
  it("accepts each rule kind and rejects malformed shapes", () => {
    expect(() => validatePricingRule(rule())).not.toThrow();
    expect(() =>
      validatePricingRule(rule({ kind: "fixed", percentBps: null, fixedMinor: 500 })),
    ).not.toThrow();
    expect(() =>
      validatePricingRule(
        rule({
          kind: "tiered",
          percentBps: null,
          tiers: [
            { fromNetMinor: 0, toNetMinor: 10_000, percentBps: 500 },
            { fromNetMinor: 10_000, toNetMinor: null, fixedMinor: 750 },
          ],
        }),
      ),
    ).not.toThrow();

    expect(() => validatePricingRule(rule({ percentBps: null }))).toThrow(PricingRuleError);
    expect(() => validatePricingRule(rule({ kind: "fixed", fixedMinor: null }))).toThrow(
      PricingRuleError,
    );
    expect(() => validatePricingRule(rule({ scopeValue: "  " }))).toThrow(PricingRuleError);
    expect(() => validatePricingRule(rule({ currencyCode: "XYZ" as never }))).toThrow(
      PricingRuleError,
    );
    expect(() =>
      validatePricingRule(
        rule({ validFrom: "2026-02-01T00:00:00.000Z", validUntil: "2026-01-01T00:00:00.000Z" }),
      ),
    ).toThrow(PricingRuleError);
    expect(() =>
      validatePricingRule(rule({ rounding: { mode: "half-up", incrementMinor: 0 } })),
    ).toThrow(PricingRuleError);
    expect(() => validatePricingRule(rule({ percentBps: -100 }))).toThrow(PricingRuleError);
  });

  it("rejects overlapping, unsorted and open non-final tiers", () => {
    const tiered = (tiers: PricingRule["tiers"]) =>
      rule({ kind: "tiered", percentBps: null, tiers });

    expect(() =>
      validatePricingRule(
        tiered([
          { fromNetMinor: 0, toNetMinor: 10_000, percentBps: 500 },
          { fromNetMinor: 9_999, toNetMinor: null, percentBps: 700 },
        ]),
      ),
    ).toThrow(/sorted and non-overlapping/);
    expect(() =>
      validatePricingRule(
        tiered([
          { fromNetMinor: 10_000, toNetMinor: 20_000, percentBps: 500 },
          { fromNetMinor: 0, toNetMinor: 5_000, percentBps: 700 },
        ]),
      ),
    ).toThrow(PricingRuleError);
    expect(() =>
      validatePricingRule(tiered([{ fromNetMinor: 0, toNetMinor: 10_000, percentBps: 500 }])),
    ).toThrow(/final tier/);
    expect(() =>
      validatePricingRule(
        tiered([
          { fromNetMinor: 0, toNetMinor: null, percentBps: 500 },
          { fromNetMinor: 10_000, toNetMinor: null, percentBps: 700 },
        ]),
      ),
    ).toThrow(/final tier/);
    expect(() =>
      validatePricingRule(
        tiered([{ fromNetMinor: 0, toNetMinor: null, percentBps: 500, fixedMinor: 100 }]),
      ),
    ).toThrow(/exactly one/);
  });
});

describe("pricing engine", () => {
  it("applies a percent markup with rounding and records the rule trace", () => {
    const snapshot = quote();

    expect(snapshot).toMatchObject({
      version: PRICING_SNAPSHOT_VERSION,
      currency: "GBP",
      nights: 2,
      subtotalMinor: 11_000,
      taxesMinor: 2_000,
      feesMinor: 500,
      totalMinor: 13_500,
      computedAt,
      rounding: { mode: "half-up", currencyExponent: 2, incrementMinor: 1 },
      pricing: {
        netAmountMinor: 10_000,
        marginMinor: 1_000,
        appliedRuleId: rule().id,
        computedFrom: "supplier_net",
        display: { taxes: "separate", fees: "separate" },
        ruleTrace: [
          {
            ruleId: rule().id,
            outcome: "applied",
            reason: "applied",
          },
        ],
      },
    });
    expect(snapshot.nightlyRates).toEqual([
      { date: "2026-07-01", amountMinor: 5_500 },
      { date: "2026-07-02", amountMinor: 5_500 },
    ]);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.pricing)).toBe(true);
    expect(Object.isFrozen(snapshot.pricing.ruleTrace[0])).toBe(true);

    expect(quote()).toEqual(snapshot);
  });

  it("honours display policy so included taxes and fees do not inflate the total", () => {
    const snapshot = quote({
      rules: [
        rule({
          displayPolicy: { taxes: "included", fees: "separate" },
        }),
      ],
    });

    expect(snapshot.taxesMinor).toBe(2_000);
    expect(snapshot.feesMinor).toBe(500);
    expect(snapshot.totalMinor).toBe(11_500);
    expect(snapshot.pricing.display).toEqual({ taxes: "included", fees: "separate" });
  });

  it("resolves overlapping rules by scope, priority and id regardless of input order", () => {
    const hotel = rule({
      id: "hotel-rule",
      name: "Hotel override",
      scope: "hotel",
      scopeValue: "HOTEL-1",
      percentBps: 2_000,
    });
    const agency = rule({
      id: "agency-rule",
      name: "Agency markup",
      scope: "agency",
      scopeValue: "agency-1",
      priority: 100,
      percentBps: 1_500,
    });
    const supplier = rule({
      id: "supplier-rule",
      name: "Supplier markup",
      scope: "supplier",
      scopeValue: "supplier-1",
      priority: 500,
      percentBps: 1_200,
    });
    const market = rule({ id: "market-rule", percentBps: 1_000 });
    const context = {
      market: "uk",
      supplierId: "SUPPLIER-1",
      agencyId: "agency-1",
      hotelId: "hotel-1",
    };

    const withHotel = quote({ rules: [market, supplier, agency, hotel], context });
    expect(withHotel.pricing.appliedRuleId).toBe("hotel-rule");
    expect(withHotel.subtotalMinor).toBe(12_000);
    expect(withHotel.pricing.ruleTrace.map((entry) => [entry.ruleId, entry.reason])).toEqual([
      ["hotel-rule", "applied"],
      ["agency-rule", "lower_precedence"],
      ["supplier-rule", "lower_precedence"],
      ["market-rule", "lower_precedence"],
    ]);

    const withoutHotel = quote({ rules: [market, agency, supplier], context });
    expect(withoutHotel.pricing.appliedRuleId).toBe("agency-rule");
    expect(withoutHotel.subtotalMinor).toBe(11_500);

    const priorityTie = quote({
      rules: [
        rule({
          id: "b-rule",
          scope: "supplier",
          scopeValue: "supplier-1",
          priority: 10,
          percentBps: 800,
        }),
        rule({
          id: "a-rule",
          scope: "supplier",
          scopeValue: "supplier-1",
          priority: 10,
          percentBps: 900,
        }),
      ],
      context,
    });
    expect(priorityTie.pricing.appliedRuleId).toBe("a-rule");
    expect(priorityTie.subtotalMinor).toBe(10_900);
  });

  it("skips disabled, wrong-currency, out-of-window and unmatched-scope rules", () => {
    const now = "2026-06-01T12:00:00.000Z";
    const snapshot = quote({
      computedAt: now,
      context: { market: "UK" },
      rules: [
        rule({ id: "future", validFrom: "2026-06-02T00:00:00.000Z", percentBps: 9_000 }),
        rule({ id: "expired", validUntil: "2026-06-01T12:00:00.000Z", percentBps: 9_000 }),
        rule({ id: "other-currency", currencyCode: "USD", percentBps: 9_000 }),
        rule({ id: "other-market", scopeValue: "FR", percentBps: 9_000 }),
        rule({ id: "disabled", enabled: false, percentBps: 9_000 }),
        rule({ id: "active", percentBps: 500 }),
      ],
    });

    expect(snapshot.pricing.appliedRuleId).toBe("active");
    expect(snapshot.subtotalMinor).toBe(10_500);
    expect(snapshot.pricing.ruleTrace.map((entry) => [entry.ruleId, entry.reason])).toEqual([
      ["active", "applied"],
      ["disabled", "disabled"],
      ["expired", "expired"],
      ["future", "not_yet_valid"],
      ["other-currency", "currency_mismatch"],
      ["other-market", "scope_mismatch"],
    ]);

    const fallback = quote({
      computedAt: now,
      context: { market: "UK" },
      rules: [
        rule({ id: "future", validFrom: "2026-06-02T00:00:00.000Z" }),
        rule({ id: "expired", validUntil: "2026-06-01T12:00:00.000Z" }),
        rule({ id: "other-currency", currencyCode: "USD" }),
        rule({ id: "other-market", scopeValue: "FR" }),
        rule({ id: "disabled", enabled: false }),
      ],
    });
    expect(fallback.pricing.appliedRuleId).toBeNull();
    expect(fallback.subtotalMinor).toBe(10_000);
    expect(fallback.pricing.ruleTrace).toHaveLength(5);
    expect(fallback.pricing.ruleTrace.map((entry) => entry.reason).sort()).toEqual(
      ["disabled", "expired", "currency_mismatch", "not_yet_valid", "scope_mismatch"].sort(),
    );
  });

  it("uses the valid window boundary as inclusive start and exclusive end", () => {
    const start = quote({
      computedAt: "2026-06-01T00:00:00.000Z",
      rules: [
        rule({ validFrom: "2026-06-01T00:00:00.000Z", validUntil: "2026-06-02T00:00:00.000Z" }),
      ],
    });
    expect(start.pricing.appliedRuleId).toBe(rule().id);

    const end = quote({
      computedAt: "2026-06-02T00:00:00.000Z",
      rules: [
        rule({ validFrom: "2026-06-01T00:00:00.000Z", validUntil: "2026-06-02T00:00:00.000Z" }),
      ],
    });
    expect(end.pricing.appliedRuleId).toBeNull();
  });

  it("applies fixed and tiered rules at their exact boundaries", () => {
    const fixed = quote({
      rules: [rule({ kind: "fixed", percentBps: null, fixedMinor: 750 })],
    });
    expect(fixed.subtotalMinor).toBe(10_750);
    expect(fixed.pricing.marginMinor).toBe(750);

    const tieredRule = rule({
      kind: "tiered",
      percentBps: null,
      tiers: [
        { fromNetMinor: 0, toNetMinor: 10_000, percentBps: 1_000 },
        { fromNetMinor: 10_000, toNetMinor: 20_000, fixedMinor: 1_500 },
        { fromNetMinor: 20_000, toNetMinor: null, percentBps: 500 },
      ],
    });
    expect(quote({ netAmountMinor: 9_999, rules: [tieredRule] }).subtotalMinor).toBe(10_999);
    expect(quote({ netAmountMinor: 10_000, rules: [tieredRule] }).subtotalMinor).toBe(11_500);
    expect(quote({ netAmountMinor: 20_000, rules: [tieredRule] }).subtotalMinor).toBe(21_000);
    expect(quote({ netAmountMinor: 20_000, rules: [tieredRule] }).pricing.marginMinor).toBe(1_000);

    const gapRule = rule({
      kind: "tiered",
      percentBps: null,
      tiers: [
        { fromNetMinor: 0, toNetMinor: 1_000, percentBps: 1_000 },
        { fromNetMinor: 5_000, toNetMinor: null, percentBps: 2_000 },
      ],
    });
    const gap = quote({ netAmountMinor: 2_000, rules: [gapRule] });
    expect(gap.pricing.appliedRuleId).toBeNull();
    expect(gap.pricing.ruleTrace[0]).toMatchObject({
      outcome: "skipped",
      reason: "no_matching_tier",
    });
  });

  it("applies rounding modes and increments to the selling subtotal", () => {
    const rounding = (mode: PricingRule["rounding"]["mode"], incrementMinor: number) =>
      quote({
        netAmountMinor: 10_005,
        rules: [
          rule({
            percentBps: 1_000,
            rounding: { mode, incrementMinor },
          }),
        ],
      }).subtotalMinor;

    // 10005 * 1.1 = 11005.5
    expect(rounding("half-up", 1)).toBe(11_006);
    expect(rounding("half-even", 1)).toBe(11_006);
    expect(rounding("down", 1)).toBe(11_005);
    expect(rounding("up", 1)).toBe(11_006);
    expect(rounding("half-up", 10)).toBe(11_010);
    expect(rounding("down", 10)).toBe(11_000);
    expect(rounding("up", 10)).toBe(11_010);
  });

  it("rejects negative margins unless allowed and never allows a negative selling total", () => {
    expect(() =>
      quote({ rules: [rule({ percentBps: -500, allowNegativeMargin: true, fixedMinor: null })] }),
    ).not.toThrow();
    const discounted = quote({
      rules: [rule({ percentBps: -500, allowNegativeMargin: true })],
    });
    expect(discounted.subtotalMinor).toBe(9_500);
    expect(discounted.pricing.marginMinor).toBe(-500);

    expect(() =>
      applyPricingRule(
        10_000,
        rule({ kind: "fixed", percentBps: null, fixedMinor: -20_000, allowNegativeMargin: true }),
      ),
    ).toThrow(/negative selling amount/);

    // Rounding down with a coarse increment can drop below net even for a non-negative rule.
    expect(() =>
      quote({
        netAmountMinor: 10_005,
        rules: [rule({ percentBps: 0, rounding: { mode: "down", incrementMinor: 10 } })],
      }),
    ).toThrow(/negative margin/);
  });

  it("allocates nightly selling rates with the net ratios and preserves the subtotal", () => {
    const snapshot = quote({
      netAmountMinor: 10_001,
      nightlyNetRatesMinor: [6_000, 4_001],
    });
    expect(snapshot.nightlyRates.reduce((total, night) => total + night.amountMinor, 0)).toBe(
      snapshot.subtotalMinor,
    );
    expect(snapshot.nightlyRates[0]!.amountMinor).toBeGreaterThan(
      snapshot.nightlyRates[1]!.amountMinor,
    );
  });
});

describe("pricing properties", () => {
  it("always reconciles subtotal, margin and nightly allocation for percent rules", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 500_000 }),
        fc.integer({ min: 0, max: 100_000 }),
        fc.integer({ min: 1, max: 12 }),
        (netAmountMinor, percentBps, nights) => {
          const snapshot = quote({
            netAmountMinor,
            taxesMinor: 0,
            feesMinor: 0,
            checkIn: "2026-07-01",
            checkOut: new Date(Date.UTC(2026, 6, 1 + nights)).toISOString().slice(0, 10),
            rules: [
              rule({
                percentBps,
                rounding: { mode: "half-up", incrementMinor: 1 },
              }),
            ],
          });
          expect(snapshot.version).toBe(PRICING_SNAPSHOT_VERSION);
          expect(snapshot.nights).toBe(nights);
          expect(snapshot.nightlyRates.reduce((total, night) => total + night.amountMinor, 0)).toBe(
            snapshot.subtotalMinor,
          );
          expect(snapshot.subtotalMinor - snapshot.pricing.netAmountMinor).toBe(
            snapshot.pricing.marginMinor,
          );
          expect(snapshot.totalMinor).toBe(
            snapshot.subtotalMinor + snapshot.taxesMinor + snapshot.feesMinor,
          );
          expect(snapshot.subtotalMinor).toBeGreaterThanOrEqual(netAmountMinor);
          expect(
            quote({
              netAmountMinor,
              taxesMinor: 0,
              feesMinor: 0,
              checkIn: "2026-07-01",
              checkOut: new Date(Date.UTC(2026, 6, 1 + nights)).toISOString().slice(0, 10),
              rules: [
                rule({
                  percentBps,
                  rounding: { mode: "half-up", incrementMinor: 1 },
                }),
              ],
            }),
          ).toEqual(snapshot);
        },
      ),
    );
  });

  it("produces deterministic traces regardless of rule input order", () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.constantFrom("a", "b", "c", "d"), { minLength: 4, maxLength: 4 }),
        (ids) => {
          const rules = ids.map((id, index) =>
            rule({
              id,
              scope: index % 2 === 0 ? "market" : "supplier",
              scopeValue: index % 2 === 0 ? "UK" : "supplier-1",
              priority: (index * 7) % 4,
              percentBps: 500 + index * 100,
            }),
          );
          const snapshot = quote({
            rules,
            context: { market: "UK", supplierId: "supplier-1" },
          });
          const reversed = quote({
            rules: [...rules].reverse(),
            context: { market: "UK", supplierId: "supplier-1" },
          });
          expect(reversed).toEqual(snapshot);
          expect(snapshot.totalMinor).toBeGreaterThanOrEqual(snapshot.subtotalMinor);
        },
      ),
    );
  });
});

import Decimal from "decimal.js";
import {
  allocate,
  assertAmountMinor,
  currencyExponent,
  money,
  normalizeCurrency,
  type CurrencyCode,
  type RoundingMode,
} from "./money.js";
import {
  addDays,
  countNights,
  toDateOnly,
  type PriceRuleVersions,
  type PriceSnapshotFx,
  type PriceSnapshotFxInput,
  type PriceSnapshotNight,
} from "./snapshot.js";

export const PRICING_SNAPSHOT_VERSION = 2 as const;

export const PRICING_RULE_SCOPES = ["market", "supplier", "agency", "hotel"] as const;
export const PRICING_RULE_KINDS = ["percent", "fixed", "tiered"] as const;
export const PRICING_DISPLAY_MODES = ["separate", "included"] as const;
export const PRICING_TRACE_REASONS = [
  "applied",
  "disabled",
  "currency_mismatch",
  "not_yet_valid",
  "expired",
  "scope_mismatch",
  "no_matching_tier",
  "lower_precedence",
] as const;

/** Most specific scope wins; ties break on priority (higher first) and then the rule id. */
export const PRICING_RULE_SCOPE_PRECEDENCE = {
  hotel: 4,
  agency: 3,
  supplier: 2,
  market: 1,
} as const;

export const PRICING_RULE_LIMITS = {
  nameMaxLength: 120,
  scopeValueMaxLength: 120,
  priorityMin: 0,
  priorityMax: 1_000,
  percentBpsMin: -100_000,
  percentBpsMax: 100_000,
  fixedMinorMin: -100_000_000,
  fixedMinorMax: 100_000_000,
  tierMaxCount: 20,
  roundingIncrementMinorMin: 1,
  roundingIncrementMinorMax: 10_000,
} as const;

export type PricingRuleScope = (typeof PRICING_RULE_SCOPES)[number];
export type PricingRuleKind = (typeof PRICING_RULE_KINDS)[number];
export type PricingDisplayMode = (typeof PRICING_DISPLAY_MODES)[number];
export type PricingTraceReason = (typeof PRICING_TRACE_REASONS)[number];

export type PricingDisplayPolicy = {
  readonly taxes: PricingDisplayMode;
  readonly fees: PricingDisplayMode;
};

export type PricingRoundingPolicy = {
  readonly mode: RoundingMode;
  readonly incrementMinor: number;
};

export const DEFAULT_PRICING_DISPLAY_POLICY: PricingDisplayPolicy = Object.freeze({
  taxes: "separate",
  fees: "separate",
});

export const DEFAULT_PRICING_ROUNDING_POLICY: PricingRoundingPolicy = Object.freeze({
  mode: "half-up",
  incrementMinor: 1,
});

/** One band of a tiered rule: `fromNetMinor <= net < toNetMinor`, with a null upper bound open. */
export type PricingRuleTier = {
  readonly fromNetMinor: number;
  readonly toNetMinor: number | null;
  readonly percentBps?: number | null;
  readonly fixedMinor?: number | null;
};

export type PricingRule = {
  readonly id: string;
  readonly name: string;
  readonly scope: PricingRuleScope;
  readonly scopeValue: string;
  readonly kind: PricingRuleKind;
  readonly priority: number;
  readonly currencyCode: CurrencyCode;
  readonly percentBps: number | null;
  readonly fixedMinor: number | null;
  readonly tiers: readonly PricingRuleTier[];
  readonly rounding: PricingRoundingPolicy;
  readonly displayPolicy: PricingDisplayPolicy;
  readonly allowNegativeMargin: boolean;
  readonly enabled: boolean;
  readonly validFrom: string | null;
  readonly validUntil: string | null;
};

export type PricingRuleTraceEntry = {
  readonly ruleId: string;
  readonly name: string;
  readonly scope: PricingRuleScope;
  readonly priority: number;
  readonly outcome: "applied" | "skipped";
  readonly reason: PricingTraceReason;
};

export type SupplierPricingContext = {
  readonly market?: string | null;
  readonly supplierId?: string | null;
  readonly agencyId?: string | null;
  readonly hotelId?: string | null;
};

export type SupplierPricingInput = {
  readonly currency: string;
  readonly netAmountMinor: number;
  readonly taxesMinor?: number;
  readonly feesMinor?: number;
  readonly checkIn: string | Date;
  readonly checkOut: string | Date;
  readonly computedAt?: Date | string;
  readonly rules: readonly PricingRule[];
  readonly context?: SupplierPricingContext;
  readonly nightlyNetRatesMinor?: readonly number[];
  readonly ruleVersions?: Readonly<Record<string, string>>;
  readonly fx?: PriceSnapshotFxInput;
};

export type PricingSnapshotV2 = {
  readonly version: typeof PRICING_SNAPSHOT_VERSION;
  readonly currency: CurrencyCode;
  readonly nights: number;
  readonly nightlyRates: readonly PriceSnapshotNight[];
  readonly subtotalMinor: number;
  readonly taxesMinor: number;
  readonly feesMinor: number;
  readonly totalMinor: number;
  readonly computedAt: string;
  readonly rounding: {
    readonly mode: RoundingMode;
    readonly currencyExponent: number;
    readonly incrementMinor: number;
  };
  readonly rules: PriceRuleVersions;
  readonly fx?: PriceSnapshotFx;
  readonly pricing: {
    readonly netAmountMinor: number;
    readonly marginMinor: number;
    readonly appliedRuleId: string | null;
    readonly ruleTrace: readonly PricingRuleTraceEntry[];
    readonly display: PricingDisplayPolicy;
    readonly computedFrom: "supplier_net";
  };
};

export class PricingRuleError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PricingRuleError";
  }
}

const ROUNDING_MODES: Record<RoundingMode, Decimal.Rounding> = {
  "half-up": Decimal.ROUND_HALF_UP,
  "half-even": Decimal.ROUND_HALF_EVEN,
  down: Decimal.ROUND_DOWN,
  up: Decimal.ROUND_UP,
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isValidRoundingMode = (value: unknown): value is RoundingMode =>
  typeof value === "string" && Object.hasOwn(ROUNDING_MODES, value);

function assertBoundedInteger(value: unknown, min: number, max: number, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) {
    throw new PricingRuleError(`${label} must be an integer between ${min} and ${max}`);
  }
  return value;
}

function parseTimestamp(value: string | Date, label: string): number {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new PricingRuleError(`Invalid ${label} timestamp`);
  }
  return date.getTime();
}

function parseOptionalTimestamp(value: string | null, label: string): number | null {
  if (value === null) return null;
  if (typeof value !== "string") {
    throw new PricingRuleError(`Invalid ${label} timestamp`);
  }
  return parseTimestamp(value, label);
}

function validateRoundingPolicy(value: unknown): PricingRoundingPolicy {
  if (!isRecord(value)) {
    throw new PricingRuleError("Rounding policy must be an object");
  }
  const mode = value.mode;
  if (!isValidRoundingMode(mode)) {
    throw new PricingRuleError("Rounding mode must be half-up, half-even, down or up");
  }
  const incrementMinor = assertBoundedInteger(
    value.incrementMinor,
    PRICING_RULE_LIMITS.roundingIncrementMinorMin,
    PRICING_RULE_LIMITS.roundingIncrementMinorMax,
    "Rounding increment",
  );
  return { mode, incrementMinor };
}

function validateDisplayPolicy(value: unknown): PricingDisplayPolicy {
  if (!isRecord(value)) {
    throw new PricingRuleError("Display policy must be an object");
  }
  const readMode = (entry: unknown, label: string): PricingDisplayMode => {
    if (entry !== "separate" && entry !== "included") {
      throw new PricingRuleError(`${label} display policy must be separate or included`);
    }
    return entry;
  };
  return {
    taxes: readMode(value.taxes, "Taxes"),
    fees: readMode(value.fees, "Fees"),
  };
}

function validateTierAdjustment(
  tier: Record<string, unknown>,
  index: number,
  allowNegativeMargin: boolean,
): void {
  const hasPercent = tier.percentBps !== undefined && tier.percentBps !== null;
  const hasFixed = tier.fixedMinor !== undefined && tier.fixedMinor !== null;
  if (hasPercent === hasFixed) {
    throw new PricingRuleError(
      `Tier ${index + 1} must set exactly one of percentBps or fixedMinor`,
    );
  }
  if (hasPercent) {
    const percentBps = assertBoundedInteger(
      tier.percentBps,
      PRICING_RULE_LIMITS.percentBpsMin,
      PRICING_RULE_LIMITS.percentBpsMax,
      `Tier ${index + 1} percentBps`,
    );
    if (percentBps < 0 && !allowNegativeMargin) {
      throw new PricingRuleError(
        `Tier ${index + 1} produces a negative margin; enable allowNegativeMargin to permit it`,
      );
    }
  }
  if (hasFixed) {
    const fixedMinor = assertBoundedInteger(
      tier.fixedMinor,
      PRICING_RULE_LIMITS.fixedMinorMin,
      PRICING_RULE_LIMITS.fixedMinorMax,
      `Tier ${index + 1} fixedMinor`,
    );
    if (fixedMinor < 0 && !allowNegativeMargin) {
      throw new PricingRuleError(
        `Tier ${index + 1} produces a negative margin; enable allowNegativeMargin to permit it`,
      );
    }
  }
}

/**
 * Validates a rule independent of any quote. Negative adjustments are refused unless the rule
 * explicitly opts into negative margins; tiered bands must be sorted and non-overlapping with a
 * single open-ended final band.
 */
export function validatePricingRule(rule: PricingRule): void {
  if (!isRecord(rule)) {
    throw new PricingRuleError("Pricing rule must be an object");
  }
  if (typeof rule.id !== "string" || rule.id.trim().length === 0 || rule.id.length > 200) {
    throw new PricingRuleError("Pricing rule id is required");
  }
  if (
    typeof rule.name !== "string" ||
    rule.name.trim().length === 0 ||
    rule.name.trim().length > PRICING_RULE_LIMITS.nameMaxLength
  ) {
    throw new PricingRuleError(
      `Pricing rule name must be 1-${PRICING_RULE_LIMITS.nameMaxLength} characters`,
    );
  }
  if (!(PRICING_RULE_SCOPES as readonly string[]).includes(rule.scope)) {
    throw new PricingRuleError("Pricing rule scope must be market, supplier, agency or hotel");
  }
  if (
    typeof rule.scopeValue !== "string" ||
    rule.scopeValue.trim().length === 0 ||
    rule.scopeValue.trim().length > PRICING_RULE_LIMITS.scopeValueMaxLength
  ) {
    throw new PricingRuleError(
      `Pricing rule scope value must be 1-${PRICING_RULE_LIMITS.scopeValueMaxLength} characters`,
    );
  }
  if (!(PRICING_RULE_KINDS as readonly string[]).includes(rule.kind)) {
    throw new PricingRuleError("Pricing rule kind must be percent, fixed or tiered");
  }
  assertBoundedInteger(
    rule.priority,
    PRICING_RULE_LIMITS.priorityMin,
    PRICING_RULE_LIMITS.priorityMax,
    "Priority",
  );
  try {
    normalizeCurrency(rule.currencyCode);
  } catch {
    throw new PricingRuleError("Pricing rule currency is not supported");
  }
  if (typeof rule.enabled !== "boolean" || typeof rule.allowNegativeMargin !== "boolean") {
    throw new PricingRuleError("Pricing rule flags must be booleans");
  }
  validateRoundingPolicy(rule.rounding);
  validateDisplayPolicy(rule.displayPolicy);

  const validFrom = parseOptionalTimestamp(rule.validFrom, "validFrom");
  const validUntil = parseOptionalTimestamp(rule.validUntil, "validUntil");
  if (validFrom !== null && validUntil !== null && validFrom >= validUntil) {
    throw new PricingRuleError("validFrom must be earlier than validUntil");
  }

  const hasPercent = rule.percentBps !== null && rule.percentBps !== undefined;
  const hasFixed = rule.fixedMinor !== null && rule.fixedMinor !== undefined;
  const tiers = rule.tiers ?? [];
  if (!Array.isArray(tiers)) {
    throw new PricingRuleError("Tiers must be a list");
  }

  switch (rule.kind) {
    case "percent": {
      if (!hasPercent || hasFixed || tiers.length > 0) {
        throw new PricingRuleError("A percent rule requires percentBps only");
      }
      const percentBps = assertBoundedInteger(
        rule.percentBps,
        PRICING_RULE_LIMITS.percentBpsMin,
        PRICING_RULE_LIMITS.percentBpsMax,
        "percentBps",
      );
      if (percentBps < 0 && !rule.allowNegativeMargin) {
        throw new PricingRuleError(
          "Percent rule produces a negative margin; enable allowNegativeMargin to permit it",
        );
      }
      break;
    }
    case "fixed": {
      if (!hasFixed || hasPercent || tiers.length > 0) {
        throw new PricingRuleError("A fixed rule requires fixedMinor only");
      }
      const fixedMinor = assertBoundedInteger(
        rule.fixedMinor,
        PRICING_RULE_LIMITS.fixedMinorMin,
        PRICING_RULE_LIMITS.fixedMinorMax,
        "fixedMinor",
      );
      if (fixedMinor < 0 && !rule.allowNegativeMargin) {
        throw new PricingRuleError(
          "Fixed rule produces a negative margin; enable allowNegativeMargin to permit it",
        );
      }
      break;
    }
    case "tiered": {
      if (hasPercent || hasFixed) {
        throw new PricingRuleError("A tiered rule must define its adjustment in tiers only");
      }
      if (tiers.length === 0 || tiers.length > PRICING_RULE_LIMITS.tierMaxCount) {
        throw new PricingRuleError(`Tiered rules need 1-${PRICING_RULE_LIMITS.tierMaxCount} tiers`);
      }
      let previousUpper: number | null = null;
      for (const [index, tier] of tiers.entries()) {
        if (!isRecord(tier)) {
          throw new PricingRuleError(`Tier ${index + 1} must be an object`);
        }
        const from = assertBoundedInteger(
          tier.fromNetMinor,
          0,
          Number.MAX_SAFE_INTEGER,
          `Tier ${index + 1} fromNetMinor`,
        );
        if (previousUpper !== null && from < previousUpper) {
          throw new PricingRuleError("Tier ranges must be sorted and non-overlapping");
        }
        if (tier.toNetMinor === null) {
          if (index !== tiers.length - 1) {
            throw new PricingRuleError("Only the final tier may have an open upper bound");
          }
          previousUpper = null;
        } else {
          const to = assertBoundedInteger(
            tier.toNetMinor,
            0,
            Number.MAX_SAFE_INTEGER,
            `Tier ${index + 1} toNetMinor`,
          );
          if (to <= from) {
            throw new PricingRuleError(`Tier ${index + 1} upper bound must exceed its lower bound`);
          }
          previousUpper = to;
        }
        validateTierAdjustment(tier, index, rule.allowNegativeMargin);
      }
      const last = tiers[tiers.length - 1];
      if (!last || last.toNetMinor !== null) {
        throw new PricingRuleError("The final tier must have an open upper bound");
      }
      break;
    }
  }
}

function compareRulePrecedence(left: PricingRule, right: PricingRule): number {
  const scopeDelta =
    PRICING_RULE_SCOPE_PRECEDENCE[right.scope] - PRICING_RULE_SCOPE_PRECEDENCE[left.scope];
  if (scopeDelta !== 0) return scopeDelta;
  if (right.priority !== left.priority) return right.priority - left.priority;
  if (left.id < right.id) return -1;
  if (left.id > right.id) return 1;
  return 0;
}

const normalizeScopeValue = (value: string | null | undefined): string | null => {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
};

function tierForNet(
  tiers: readonly PricingRuleTier[],
  netAmountMinor: number,
): PricingRuleTier | null {
  for (const tier of tiers) {
    if (netAmountMinor < tier.fromNetMinor) continue;
    if (tier.toNetMinor === null || netAmountMinor < tier.toNetMinor) return tier;
  }
  return null;
}

type SelectedRule = {
  readonly rule: PricingRule | null;
  readonly tier: PricingRuleTier | null;
  readonly trace: PricingRuleTraceEntry[];
};

function selectPricingRule(
  rules: readonly PricingRule[],
  input: {
    currency: CurrencyCode;
    netAmountMinor: number;
    atMs: number;
    context: SupplierPricingContext;
  },
): SelectedRule {
  const sorted = [...rules].sort(compareRulePrecedence);
  const trace: PricingRuleTraceEntry[] = [];
  let winner: PricingRule | null = null;
  let winningTier: PricingRuleTier | null = null;

  const skip = (rule: PricingRule, reason: PricingTraceReason) =>
    trace.push({
      ruleId: rule.id,
      name: rule.name,
      scope: rule.scope,
      priority: rule.priority,
      outcome: "skipped",
      reason,
    });

  for (const rule of sorted) {
    if (!rule.enabled) {
      skip(rule, "disabled");
      continue;
    }
    if (rule.currencyCode !== input.currency) {
      skip(rule, "currency_mismatch");
      continue;
    }
    const validFrom = parseOptionalTimestamp(rule.validFrom, "validFrom");
    if (validFrom !== null && input.atMs < validFrom) {
      skip(rule, "not_yet_valid");
      continue;
    }
    const validUntil = parseOptionalTimestamp(rule.validUntil, "validUntil");
    if (validUntil !== null && input.atMs >= validUntil) {
      skip(rule, "expired");
      continue;
    }
    const expectedScopeValue = normalizeScopeValue(rule.scopeValue);
    const contextValue =
      rule.scope === "market"
        ? normalizeScopeValue(input.context.market)
        : rule.scope === "supplier"
          ? normalizeScopeValue(input.context.supplierId)
          : rule.scope === "agency"
            ? normalizeScopeValue(input.context.agencyId)
            : normalizeScopeValue(input.context.hotelId);
    if (!expectedScopeValue || !contextValue || expectedScopeValue !== contextValue) {
      skip(rule, "scope_mismatch");
      continue;
    }
    let candidateTier: PricingRuleTier | null = null;
    if (rule.kind === "tiered") {
      candidateTier = tierForNet(rule.tiers, input.netAmountMinor);
      if (!candidateTier) {
        skip(rule, "no_matching_tier");
        continue;
      }
    }
    if (winner) {
      skip(rule, "lower_precedence");
      continue;
    }
    winningTier = candidateTier;
    winner = rule;
    trace.push({
      ruleId: rule.id,
      name: rule.name,
      scope: rule.scope,
      priority: rule.priority,
      outcome: "applied",
      reason: "applied",
    });
  }

  return { rule: winner, tier: winningTier, trace };
}

function applyRounding(value: Decimal, policy: PricingRoundingPolicy): number {
  const steps = value
    .dividedBy(policy.incrementMinor)
    .toDecimalPlaces(0, ROUNDING_MODES[policy.mode]);
  const rounded = steps.times(policy.incrementMinor).toNumber();
  if (!Number.isSafeInteger(rounded)) {
    throw new PricingRuleError("Selling amount exceeds the safe integer range");
  }
  return rounded;
}

const adjustmentFor = (netAmountMinor: number, tier: PricingRuleTier | null, rule: PricingRule) => {
  if (tier) {
    if (tier.percentBps !== undefined && tier.percentBps !== null) {
      return new Decimal(netAmountMinor).times(tier.percentBps).dividedBy(10_000);
    }
    return new Decimal(tier.fixedMinor ?? 0);
  }
  if (rule.kind === "percent") {
    return new Decimal(netAmountMinor).times(rule.percentBps ?? 0).dividedBy(10_000);
  }
  return new Decimal(rule.fixedMinor ?? 0);
};

/** Prices one net supplier amount. Exported for previews and tests; snapshots use it internally. */
export function applyPricingRule(
  netAmountMinor: number,
  rule: PricingRule,
  tier: PricingRuleTier | null = rule.kind === "tiered"
    ? tierForNet(rule.tiers, netAmountMinor)
    : null,
): { readonly sellingAmountMinor: number; readonly marginMinor: number } {
  validatePricingRule(rule);
  assertAmountMinor(netAmountMinor);
  if (netAmountMinor < 0) {
    throw new PricingRuleError("Net amount cannot be negative");
  }
  if (rule.kind === "tiered" && !tier) {
    throw new PricingRuleError("No tier matches this net amount");
  }
  const raw = new Decimal(netAmountMinor).plus(adjustmentFor(netAmountMinor, tier, rule));
  if (raw.isNegative()) {
    throw new PricingRuleError("A rule cannot produce a negative selling amount");
  }
  const sellingAmountMinor = applyRounding(raw, rule.rounding);
  if (sellingAmountMinor < 0) {
    throw new PricingRuleError("A rule cannot produce a negative selling amount");
  }
  const marginMinor = sellingAmountMinor - netAmountMinor;
  if (marginMinor < 0 && !rule.allowNegativeMargin) {
    throw new PricingRuleError(
      "Rule produces a negative margin; enable allowNegativeMargin to permit it",
    );
  }
  return { sellingAmountMinor, marginMinor };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
    Object.freeze(value);
  }
  return value;
}

function normalizeComputedAt(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new PricingRuleError("Invalid computedAt timestamp");
  }
  return date.toISOString();
}

/**
 * Quotes a stay from a supplier's net amount using the highest-precedence applicable rule.
 * Identical inputs (including `computedAt` and the rule list) always produce an identical,
 * frozen snapshot. The trace records every candidate rule, including why it was skipped.
 */
export function quoteSupplierPrice(input: SupplierPricingInput): PricingSnapshotV2 {
  const currency = normalizeCurrency(input.currency);
  const netAmountMinor = assertAmountMinor(input.netAmountMinor);
  if (netAmountMinor < 0) {
    throw new PricingRuleError("Net amount cannot be negative");
  }
  const checkIn = toDateOnly(input.checkIn);
  const checkOut = toDateOnly(input.checkOut);
  const nights = countNights(checkIn, checkOut);
  const taxesMinor = assertAmountMinor(input.taxesMinor ?? 0);
  const feesMinor = assertAmountMinor(input.feesMinor ?? 0);
  if (taxesMinor < 0 || feesMinor < 0) {
    throw new PricingRuleError("Taxes and fees cannot be negative");
  }
  const computedAt = normalizeComputedAt(input.computedAt ?? new Date());
  const atMs = new Date(computedAt).getTime();

  for (const rule of input.rules) {
    validatePricingRule(rule);
  }

  const { rule, tier, trace } = selectPricingRule(input.rules, {
    currency,
    netAmountMinor,
    atMs,
    context: input.context ?? {},
  });

  let sellingSubtotalMinor: number;
  let marginMinor: number;
  let rounding: PricingRoundingPolicy;
  let display: PricingDisplayPolicy;
  let appliedRuleId: string | null = null;

  if (rule) {
    const applied = applyPricingRule(netAmountMinor, rule, tier);
    sellingSubtotalMinor = applied.sellingAmountMinor;
    marginMinor = applied.marginMinor;
    rounding = {
      mode: rule.rounding.mode,
      incrementMinor: rule.rounding.incrementMinor,
    };
    display = {
      taxes: rule.displayPolicy.taxes,
      fees: rule.displayPolicy.fees,
    };
    appliedRuleId = rule.id;
  } else {
    sellingSubtotalMinor = netAmountMinor;
    marginMinor = 0;
    rounding = {
      mode: DEFAULT_PRICING_ROUNDING_POLICY.mode,
      incrementMinor: DEFAULT_PRICING_ROUNDING_POLICY.incrementMinor,
    };
    display = {
      taxes: DEFAULT_PRICING_DISPLAY_POLICY.taxes,
      fees: DEFAULT_PRICING_DISPLAY_POLICY.fees,
    };
  }

  let ratios: readonly number[];
  if (input.nightlyNetRatesMinor) {
    if (input.nightlyNetRatesMinor.length !== nights) {
      throw new PricingRuleError("nightlyNetRatesMinor must cover every night");
    }
    if (input.nightlyNetRatesMinor.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
      throw new PricingRuleError("nightlyNetRatesMinor values must be positive integers");
    }
    ratios = input.nightlyNetRatesMinor;
  } else {
    ratios = Array.from({ length: nights }, () => 1);
  }

  const allocated = allocate(money(sellingSubtotalMinor, currency), ratios);
  const nightlyRates: PriceSnapshotNight[] = allocated.map((share, index) => ({
    date: addDays(checkIn, index),
    amountMinor: share.amountMinor,
  }));

  const totalMinor =
    sellingSubtotalMinor +
    (display.taxes === "separate" ? taxesMinor : 0) +
    (display.fees === "separate" ? feesMinor : 0);
  if (!Number.isSafeInteger(totalMinor)) {
    throw new PricingRuleError("Snapshot total exceeds the safe integer range");
  }

  const rules = Object.fromEntries(
    Object.entries(input.ruleVersions ?? {}).map(([key, value]) => {
      if (typeof value !== "string") {
        throw new PricingRuleError("Rule versions must be strings");
      }
      return [key, value];
    }),
  );

  const fx: PriceSnapshotFx | undefined = input.fx
    ? {
        rateSnapshotId: input.fx.rateSnapshotId,
        sourceCurrency: normalizeCurrency(input.fx.sourceCurrency),
        rate: input.fx.rate,
      }
    : undefined;

  return deepFreeze({
    version: PRICING_SNAPSHOT_VERSION,
    currency,
    nights,
    nightlyRates,
    subtotalMinor: sellingSubtotalMinor,
    taxesMinor,
    feesMinor,
    totalMinor,
    computedAt,
    rounding: {
      mode: rounding.mode,
      currencyExponent: currencyExponent(currency),
      incrementMinor: rounding.incrementMinor,
    },
    rules,
    ...(fx ? { fx } : {}),
    pricing: {
      netAmountMinor,
      marginMinor,
      appliedRuleId,
      ruleTrace: trace,
      display,
      computedFrom: "supplier_net",
    },
  });
}

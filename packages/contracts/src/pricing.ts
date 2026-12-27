import { z } from "zod";
import { optionalBody, trimmedText } from "./body";
import { cursorPageSchema } from "./pagination";
import { isoDateSchema, isoDateTimeInputSchema, isoDateTimeSchema, uuidSchema } from "./primitives";

export const PRICING_CURRENCY = "GBP" as const;

export const PRICING_RULE_SCOPE_VALUES = ["market", "supplier", "agency", "hotel"] as const;
export const PRICING_RULE_KIND_VALUES = ["percent", "fixed", "tiered"] as const;
export const PRICING_DISPLAY_MODE_VALUES = ["separate", "included"] as const;
export const PRICING_ROUNDING_MODE_VALUES = ["half-up", "half-even", "down", "up"] as const;
export const PRICING_TRACE_REASON_VALUES = [
  "applied",
  "disabled",
  "currency_mismatch",
  "not_yet_valid",
  "expired",
  "scope_mismatch",
  "no_matching_tier",
  "lower_precedence",
] as const;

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
  netAmountMaxMinor: 100_000_000_000,
} as const;

export const pricingRuleScopeSchema = z.enum(PRICING_RULE_SCOPE_VALUES);
export const pricingRuleKindSchema = z.enum(PRICING_RULE_KIND_VALUES);
export const pricingDisplayModeSchema = z.enum(PRICING_DISPLAY_MODE_VALUES);
export const pricingRoundingModeSchema = z.enum(PRICING_ROUNDING_MODE_VALUES);
export const pricingTraceReasonSchema = z.enum(PRICING_TRACE_REASON_VALUES);

export const pricingDisplayPolicySchema = z.object({
  taxes: pricingDisplayModeSchema,
  fees: pricingDisplayModeSchema,
});

export const pricingRoundingPolicySchema = z.object({
  mode: pricingRoundingModeSchema,
  incrementMinor: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.roundingIncrementMinorMin)
    .max(PRICING_RULE_LIMITS.roundingIncrementMinorMax),
});

/** One tier band: `fromNetMinor <= net < toNetMinor`, with a null upper bound open-ended. */
export const pricingRuleTierSchema = z.object({
  fromNetMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  toNetMinor: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).nullable(),
  percentBps: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.percentBpsMin)
    .max(PRICING_RULE_LIMITS.percentBpsMax)
    .nullable()
    .optional(),
  fixedMinor: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.fixedMinorMin)
    .max(PRICING_RULE_LIMITS.fixedMinorMax)
    .nullable()
    .optional(),
});

/** A persisted pricing rule. */
export const pricingRuleSchema = z.object({
  id: uuidSchema,
  name: z.string(),
  scope: pricingRuleScopeSchema,
  scopeValue: z.string(),
  kind: pricingRuleKindSchema,
  priority: z.number().int(),
  currencyCode: z.literal(PRICING_CURRENCY),
  percentBps: z.number().int().nullable(),
  fixedMinor: z.number().int().nullable(),
  tiers: z.array(pricingRuleTierSchema),
  rounding: pricingRoundingPolicySchema,
  displayPolicy: pricingDisplayPolicySchema,
  allowNegativeMargin: z.boolean(),
  enabled: z.boolean(),
  validFrom: isoDateTimeSchema.nullable(),
  validUntil: isoDateTimeSchema.nullable(),
  createdByUserId: uuidSchema.nullable(),
  createdAt: isoDateTimeSchema,
  updatedAt: isoDateTimeSchema,
});

export const pricingRulePageSchema = cursorPageSchema(pricingRuleSchema);

const pricingRuleFields = {
  name: trimmedText(PRICING_RULE_LIMITS.nameMaxLength, 1),
  scope: pricingRuleScopeSchema,
  scopeValue: trimmedText(PRICING_RULE_LIMITS.scopeValueMaxLength, 1),
  kind: pricingRuleKindSchema,
  priority: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.priorityMin)
    .max(PRICING_RULE_LIMITS.priorityMax)
    .optional(),
  currencyCode: z.literal(PRICING_CURRENCY).optional(),
  percentBps: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.percentBpsMin)
    .max(PRICING_RULE_LIMITS.percentBpsMax)
    .nullable()
    .optional(),
  fixedMinor: z
    .number()
    .int()
    .min(PRICING_RULE_LIMITS.fixedMinorMin)
    .max(PRICING_RULE_LIMITS.fixedMinorMax)
    .nullable()
    .optional(),
  tiers: z.array(pricingRuleTierSchema).max(PRICING_RULE_LIMITS.tierMaxCount).optional(),
  rounding: pricingRoundingPolicySchema.optional(),
  displayPolicy: pricingDisplayPolicySchema.optional(),
  allowNegativeMargin: z.boolean().optional(),
  enabled: z.boolean().optional(),
  validFrom: isoDateTimeInputSchema.nullable().optional(),
  validUntil: isoDateTimeInputSchema.nullable().optional(),
};

/** `POST /api/v1/admin/pricing-rules`. Cross-field shape is checked against the pricing engine. */
export const createPricingRuleRequestSchema = z.object(pricingRuleFields);

/** `PATCH /api/v1/admin/pricing-rules/:id`. Omitted fields keep their current values. */
export const updatePricingRuleRequestSchema = optionalBody(
  z.object({
    name: pricingRuleFields.name.optional(),
    scope: pricingRuleScopeSchema.optional(),
    scopeValue: pricingRuleFields.scopeValue.optional(),
    kind: pricingRuleKindSchema.optional(),
    priority: pricingRuleFields.priority,
    currencyCode: pricingRuleFields.currencyCode,
    percentBps: pricingRuleFields.percentBps,
    fixedMinor: pricingRuleFields.fixedMinor,
    tiers: pricingRuleFields.tiers,
    rounding: pricingRuleFields.rounding,
    displayPolicy: pricingRuleFields.displayPolicy,
    allowNegativeMargin: pricingRuleFields.allowNegativeMargin,
    enabled: pricingRuleFields.enabled,
    validFrom: pricingRuleFields.validFrom,
    validUntil: pricingRuleFields.validUntil,
  }),
);

export const pricingRuleContextSchema = z.object({
  market: trimmedText(120, 1).optional(),
  supplierId: trimmedText(120, 1).optional(),
  agencyId: trimmedText(120, 1).optional(),
  hotelId: trimmedText(120, 1).optional(),
});

export const pricingRuleTraceEntrySchema = z.object({
  ruleId: z.string(),
  name: z.string(),
  scope: pricingRuleScopeSchema,
  priority: z.number().int(),
  outcome: z.enum(["applied", "skipped"]),
  reason: pricingTraceReasonSchema,
});

export const pricingSnapshotNightSchema = z.object({
  date: isoDateSchema,
  amountMinor: z.number().int(),
});

export const pricingSnapshotSchema = z.object({
  version: z.literal(2),
  currency: z.string(),
  nights: z.number().int(),
  nightlyRates: z.array(pricingSnapshotNightSchema),
  subtotalMinor: z.number().int(),
  taxesMinor: z.number().int(),
  feesMinor: z.number().int(),
  totalMinor: z.number().int(),
  computedAt: isoDateTimeSchema,
  rounding: z.object({
    mode: pricingRoundingModeSchema,
    currencyExponent: z.number().int(),
    incrementMinor: z.number().int(),
  }),
  rules: z.record(z.string(), z.string()),
  fx: z
    .object({
      rateSnapshotId: z.string(),
      sourceCurrency: z.string(),
      rate: z.string(),
    })
    .optional(),
  pricing: z.object({
    netAmountMinor: z.number().int(),
    marginMinor: z.number().int(),
    appliedRuleId: z.string().nullable(),
    ruleTrace: z.array(pricingRuleTraceEntrySchema),
    display: pricingDisplayPolicySchema,
    computedFrom: z.literal("supplier_net"),
  }),
});

/** `POST /api/v1/admin/pricing-rules/preview`. Read-only calculation over current rules. */
export const pricingPreviewRequestSchema = z.object({
  netAmountMinor: z
    .number()
    .int()
    .min(0)
    .max(PRICING_RULE_LIMITS.netAmountMaxMinor),
  taxesMinor: z.number().int().min(0).max(PRICING_RULE_LIMITS.netAmountMaxMinor).optional(),
  feesMinor: z.number().int().min(0).max(PRICING_RULE_LIMITS.netAmountMaxMinor).optional(),
  checkIn: isoDateSchema,
  checkOut: isoDateSchema,
  computedAt: isoDateTimeInputSchema.optional(),
  context: pricingRuleContextSchema.optional(),
  draftRule: createPricingRuleRequestSchema.optional(),
});

export const pricingPreviewResponseSchema = z.object({
  snapshot: pricingSnapshotSchema,
  appliedRuleName: z.string().nullable(),
});

export type PricingRuleScope = (typeof PRICING_RULE_SCOPE_VALUES)[number];
export type PricingRuleKind = (typeof PRICING_RULE_KIND_VALUES)[number];
export type PricingDisplayMode = (typeof PRICING_DISPLAY_MODE_VALUES)[number];
export type PricingRoundingMode = (typeof PRICING_ROUNDING_MODE_VALUES)[number];
export type PricingDisplayPolicy = z.infer<typeof pricingDisplayPolicySchema>;
export type PricingRoundingPolicy = z.infer<typeof pricingRoundingPolicySchema>;
export type PricingRuleTier = z.infer<typeof pricingRuleTierSchema>;
export type PricingRule = z.infer<typeof pricingRuleSchema>;
export type PricingRulePage = z.infer<typeof pricingRulePageSchema>;
export type PricingRuleTraceEntry = z.infer<typeof pricingRuleTraceEntrySchema>;
export type PricingSnapshot = z.infer<typeof pricingSnapshotSchema>;
export type PricingRuleContext = z.infer<typeof pricingRuleContextSchema>;
export type CreatePricingRuleRequest = z.infer<typeof createPricingRuleRequestSchema>;
export type UpdatePricingRuleRequest = z.infer<typeof updatePricingRuleRequestSchema>;
export type PricingPreviewRequest = z.infer<typeof pricingPreviewRequestSchema>;
export type PricingPreviewResponse = z.infer<typeof pricingPreviewResponseSchema>;

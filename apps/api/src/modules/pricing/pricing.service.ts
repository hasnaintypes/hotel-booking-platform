import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import {
  PRICING_CURRENCY,
  type CursorPage,
  type PricingPreviewResponse,
  type PricingRule as PricingRuleResponse,
  type PricingRuleKind,
  type PricingRuleScope,
} from "@hotel-booking/contracts";
import {
  DEFAULT_PRICING_DISPLAY_POLICY,
  DEFAULT_PRICING_ROUNDING_POLICY,
  PricingRuleError,
  quoteSupplierPrice,
  validatePricingRule,
  type PricingRule,
  type PricingRuleTier,
  type PricingSnapshotV2,
} from "@hotel-booking/pricing";
import { CLOCK, type Clock } from "../../common/clock";
import { anchorOf, pageOf, pageSize } from "../../common/pagination/cursor-page";
import { readTimestampCursor } from "../../common/pagination/sorted-cursor";
import type { PricingRuleWriteInput } from "../../database/repositories/pricing-rule.repository";
import {
  PricingRuleRepository,
  type PricingRuleRow,
} from "../../database/repositories/pricing-rule.repository";
import type {
  AdminPricingRuleListQueryDto,
  CreatePricingRuleDto,
  PricingPreviewDto,
  UpdatePricingRuleDto,
} from "./dto/pricing-rules.dto";

const PRICING_RULE_SCOPE = "pricing-rules:list";
const PREVIEW_RULE_ID = "draft-preview";

type RuleDraft = {
  name: string;
  scope: PricingRuleScope;
  scopeValue: string;
  kind: PricingRuleKind;
  priority: number;
  currencyCode: "GBP";
  percentBps: number | null;
  fixedMinor: number | null;
  tiers: PricingRuleTier[];
  rounding: { mode: PricingRuleResponse["rounding"]["mode"]; incrementMinor: number };
  displayPolicy: PricingRuleResponse["displayPolicy"];
  allowNegativeMargin: boolean;
  enabled: boolean;
  validFrom: string | null;
  validUntil: string | null;
};

const toIsoOrNull = (value: string | null | undefined): string | null => {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException("Invalid rule validity timestamp");
  }
  return date.toISOString();
};

/** Admin pricing rules, preview calculations and supplier-net pricing for search/quotes. */
@Injectable()
export class PricingService {
  constructor(
    private readonly repository: PricingRuleRepository,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(query: AdminPricingRuleListQueryDto): Promise<CursorPage<PricingRuleResponse>> {
    const limit = pageSize(query);
    const rows = await this.repository.listPage(
      {
        scope: query.scope,
        kind: query.kind,
        enabled: query.enabled === undefined ? undefined : query.enabled === "true",
        q: query.q,
      },
      { limit, cursor: readTimestampCursor(query.cursor, PRICING_RULE_SCOPE) },
    );
    const page = pageOf(rows, limit, PRICING_RULE_SCOPE, (row) =>
      anchorOf({ id: row.id, cursorKey: row.cursorKey }),
    );
    return {
      data: page.data.map(({ cursorKey: _cursorKey, ...row }) => this.toResponse(row)),
      pageInfo: page.pageInfo,
    };
  }

  async get(id: string): Promise<PricingRuleResponse> {
    return this.toResponse(await this.requireRow(id));
  }

  async create(dto: CreatePricingRuleDto, actorUserId: string): Promise<PricingRuleResponse> {
    const draft = this.draftFromCreate(dto);
    this.assertValidRule({ ...draft, id: PREVIEW_RULE_ID });
    const input = this.toWriteInput(draft);
    const created = await this.repository.create(input, actorUserId);
    return this.toResponse(created);
  }

  async update(
    id: string,
    dto: UpdatePricingRuleDto,
    actorUserId: string,
  ): Promise<PricingRuleResponse> {
    if (Object.values(dto).every((value) => value === undefined)) {
      throw new BadRequestException("Provide at least one pricing rule field to update");
    }
    const existing = await this.requireRow(id);
    const base = this.toDraft(existing);
    const kindChanged = dto.kind !== undefined && dto.kind !== existing.kind;
    const draft: RuleDraft = {
      name: dto.name ?? base.name,
      scope: dto.scope ?? base.scope,
      scopeValue: dto.scopeValue ?? base.scopeValue,
      kind: dto.kind ?? base.kind,
      priority: dto.priority ?? base.priority,
      currencyCode: PRICING_CURRENCY,
      percentBps:
        dto.percentBps !== undefined ? dto.percentBps : kindChanged ? null : base.percentBps,
      fixedMinor:
        dto.fixedMinor !== undefined ? dto.fixedMinor : kindChanged ? null : base.fixedMinor,
      tiers:
        dto.tiers !== undefined
          ? dto.tiers.map((tier) => this.normalizeTier(tier))
          : kindChanged
            ? []
            : base.tiers,
      rounding: dto.rounding ?? base.rounding,
      displayPolicy: dto.displayPolicy ?? base.displayPolicy,
      allowNegativeMargin: dto.allowNegativeMargin ?? base.allowNegativeMargin,
      enabled: dto.enabled ?? base.enabled,
      validFrom: dto.validFrom !== undefined ? toIsoOrNull(dto.validFrom) : base.validFrom,
      validUntil: dto.validUntil !== undefined ? toIsoOrNull(dto.validUntil) : base.validUntil,
    };
    this.assertValidRule({ ...draft, id });
    const updated = await this.repository.update(id, this.toWriteInput(draft), actorUserId);
    if (!updated) {
      throw new NotFoundException("Pricing rule not found");
    }
    return this.toResponse(updated);
  }

  async preview(dto: PricingPreviewDto): Promise<PricingPreviewResponse> {
    const persisted = (await this.repository.listEnabled()).map((row) => this.toEngineRule(row));
    const rules = [...persisted];
    if (dto.draftRule) {
      const draft = this.draftFromCreate(dto.draftRule);
      const draftRule = { ...draft, id: PREVIEW_RULE_ID };
      this.assertValidRule(draftRule);
      rules.push(draftRule);
    }

    try {
      const snapshot = quoteSupplierPrice({
        currency: PRICING_CURRENCY,
        netAmountMinor: dto.netAmountMinor,
        ...(dto.taxesMinor === undefined ? {} : { taxesMinor: dto.taxesMinor }),
        ...(dto.feesMinor === undefined ? {} : { feesMinor: dto.feesMinor }),
        checkIn: dto.checkIn,
        checkOut: dto.checkOut,
        computedAt: dto.computedAt ?? this.clock.now(),
        rules,
        ...(dto.context ? { context: dto.context } : {}),
      });
      const applied = snapshot.pricing.appliedRuleId
        ? rules.find((rule) => rule.id === snapshot.pricing.appliedRuleId)
        : undefined;
      return {
        snapshot: snapshot as PricingPreviewResponse["snapshot"],
        appliedRuleName: applied?.name ?? null,
      };
    } catch (error) {
      if (error instanceof PricingRuleError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /**
   * Prices a supplier net amount with the current enabled rules. Used by search and quote
   * persistence; callers supply the evaluation clock so snapshots stay deterministic.
   */
  async quoteSupplierNet(input: {
    netAmountMinor: number;
    taxesMinor?: number;
    feesMinor?: number;
    checkIn: string | Date;
    checkOut: string | Date;
    now: Date;
    context?: {
      market?: string | null;
      supplierId?: string | null;
      agencyId?: string | null;
      hotelId?: string | null;
    };
    nightlyNetRatesMinor?: readonly number[];
  }): Promise<PricingSnapshotV2> {
    const rules = (await this.repository.listEnabled()).map((row) => this.toEngineRule(row));
    return quoteSupplierPrice({
      currency: PRICING_CURRENCY,
      netAmountMinor: input.netAmountMinor,
      ...(input.taxesMinor === undefined ? {} : { taxesMinor: input.taxesMinor }),
      ...(input.feesMinor === undefined ? {} : { feesMinor: input.feesMinor }),
      checkIn: input.checkIn,
      checkOut: input.checkOut,
      computedAt: input.now,
      rules,
      ...(input.context ? { context: input.context } : {}),
      ...(input.nightlyNetRatesMinor ? { nightlyNetRatesMinor: input.nightlyNetRatesMinor } : {}),
    });
  }

  private async requireRow(id: string): Promise<PricingRuleRow> {
    const row = await this.repository.findById(id);
    if (!row) {
      throw new NotFoundException("Pricing rule not found");
    }
    return row;
  }

  private draftFromCreate(dto: CreatePricingRuleDto): RuleDraft {
    return {
      name: dto.name,
      scope: dto.scope,
      scopeValue: dto.scopeValue,
      kind: dto.kind,
      priority: dto.priority ?? 0,
      currencyCode: PRICING_CURRENCY,
      percentBps: dto.percentBps ?? null,
      fixedMinor: dto.fixedMinor ?? null,
      tiers: (dto.tiers ?? []).map((tier) => this.normalizeTier(tier)),
      rounding: dto.rounding ?? DEFAULT_PRICING_ROUNDING_POLICY,
      displayPolicy: dto.displayPolicy ?? DEFAULT_PRICING_DISPLAY_POLICY,
      allowNegativeMargin: dto.allowNegativeMargin ?? false,
      enabled: dto.enabled ?? true,
      validFrom: toIsoOrNull(dto.validFrom),
      validUntil: toIsoOrNull(dto.validUntil),
    };
  }

  private toDraft(row: PricingRuleRow): RuleDraft {
    return {
      name: row.name,
      scope: row.scope as PricingRuleScope,
      scopeValue: row.scopeValue,
      kind: row.kind as PricingRuleKind,
      priority: row.priority,
      currencyCode: PRICING_CURRENCY,
      percentBps: row.percentBps,
      fixedMinor: row.fixedMinor,
      tiers: this.readTiers(row.tiers),
      rounding: {
        mode: row.roundingMode as PricingRuleResponse["rounding"]["mode"],
        incrementMinor: row.roundingIncrementMinor,
      },
      displayPolicy: this.readDisplayPolicy(row.displayPolicy),
      allowNegativeMargin: row.allowNegativeMargin,
      enabled: row.enabled,
      validFrom: row.validFrom?.toISOString() ?? null,
      validUntil: row.validUntil?.toISOString() ?? null,
    };
  }

  private assertValidRule(rule: PricingRule): void {
    try {
      validatePricingRule(rule);
    } catch (error) {
      if (error instanceof PricingRuleError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  private toWriteInput(draft: RuleDraft): PricingRuleWriteInput {
    return {
      name: draft.name,
      scope: draft.scope,
      scopeValue: draft.scopeValue,
      kind: draft.kind,
      priority: draft.priority,
      currencyCode: PRICING_CURRENCY,
      percentBps: draft.percentBps,
      fixedMinor: draft.fixedMinor,
      tiers: draft.tiers,
      roundingMode: draft.rounding.mode,
      roundingIncrementMinor: draft.rounding.incrementMinor,
      displayPolicy: draft.displayPolicy,
      allowNegativeMargin: draft.allowNegativeMargin,
      enabled: draft.enabled,
      validFrom: draft.validFrom ? new Date(draft.validFrom) : null,
      validUntil: draft.validUntil ? new Date(draft.validUntil) : null,
    };
  }

  private normalizeTier(tier: {
    fromNetMinor: number;
    toNetMinor?: number | null;
    percentBps?: number | null;
    fixedMinor?: number | null;
  }): PricingRuleTier {
    return {
      fromNetMinor: tier.fromNetMinor,
      toNetMinor: tier.toNetMinor ?? null,
      ...(tier.percentBps === undefined ? {} : { percentBps: tier.percentBps }),
      ...(tier.fixedMinor === undefined ? {} : { fixedMinor: tier.fixedMinor }),
    };
  }

  private readTiers(value: unknown): PricingRuleTier[] {
    if (!Array.isArray(value)) return [];
    return value.map((entry) => {
      const tier = entry as Record<string, unknown>;
      return {
        fromNetMinor: Number(tier.fromNetMinor),
        toNetMinor: tier.toNetMinor === null ? null : Number(tier.toNetMinor),
        ...(tier.percentBps === undefined
          ? {}
          : { percentBps: tier.percentBps === null ? null : Number(tier.percentBps) }),
        ...(tier.fixedMinor === undefined
          ? {}
          : { fixedMinor: tier.fixedMinor === null ? null : Number(tier.fixedMinor) }),
      };
    });
  }

  private readDisplayPolicy(value: unknown): PricingRuleResponse["displayPolicy"] {
    const policy = (value ?? {}) as Record<string, unknown>;
    return {
      taxes: policy.taxes === "included" ? "included" : "separate",
      fees: policy.fees === "included" ? "included" : "separate",
    };
  }

  private toResponse(row: PricingRuleRow): PricingRuleResponse {
    return {
      id: row.id,
      name: row.name,
      scope: row.scope as PricingRuleScope,
      scopeValue: row.scopeValue,
      kind: row.kind as PricingRuleKind,
      priority: row.priority,
      currencyCode: PRICING_CURRENCY,
      percentBps: row.percentBps,
      fixedMinor: row.fixedMinor,
      tiers: this.readTiers(row.tiers),
      rounding: {
        mode: row.roundingMode as PricingRuleResponse["rounding"]["mode"],
        incrementMinor: row.roundingIncrementMinor,
      },
      displayPolicy: this.readDisplayPolicy(row.displayPolicy),
      allowNegativeMargin: row.allowNegativeMargin,
      enabled: row.enabled,
      validFrom: row.validFrom?.toISOString() ?? null,
      validUntil: row.validUntil?.toISOString() ?? null,
      createdByUserId: row.createdByUserId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private toEngineRule(row: PricingRuleRow): PricingRule {
    return { ...this.toDraft(row), id: row.id };
  }
}

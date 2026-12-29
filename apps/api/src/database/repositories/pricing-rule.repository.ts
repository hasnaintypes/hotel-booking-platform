import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import {
  pricingRules,
  type Database,
  type PricingRuleRow,
  type Transaction,
} from "@hotel-booking/db";
import type { PricingDisplayPolicy, PricingRuleTier, RoundingMode } from "@hotel-booking/pricing";
import { throwPostgresError } from "../../common/errors/postgres-errors";
import { afterDesc, timestampCursorKey } from "../../common/pagination/cursor-sql";
import type { CursorRow } from "../../common/pagination/cursor-page";
import { isUuid } from "../../common/utils/uuid";
import { DATABASE } from "../postgres.database";
import { withRequestTransaction } from "../request-transaction";
import { AuditRepository, type AuditExecutor } from "./audit.repository";

export type { PricingRuleRow } from "@hotel-booking/db";

export type PricingRuleListFilters = {
  scope?: PricingRuleRow["scope"];
  kind?: PricingRuleRow["kind"];
  enabled?: boolean;
  /** Matches the rule name or scope value. */
  q?: string;
};

export type PricingRulePageParams = {
  limit: number;
  cursor?: { key: string; id: string };
};

export type PricingRuleWriteInput = {
  name: string;
  scope: string;
  scopeValue: string;
  kind: string;
  priority: number;
  currencyCode: string;
  percentBps: number | null;
  fixedMinor: number | null;
  tiers: PricingRuleTier[];
  roundingMode: RoundingMode;
  roundingIncrementMinor: number;
  displayPolicy: PricingDisplayPolicy;
  allowNegativeMargin: boolean;
  enabled: boolean;
  validFrom: Date | null;
  validUntil: Date | null;
};

const ruleSummary = (row: PricingRuleRow) => ({
  id: row.id,
  name: row.name,
  scope: row.scope,
  scopeValue: row.scopeValue,
  kind: row.kind,
  priority: row.priority,
  currencyCode: row.currencyCode,
  percentBps: row.percentBps,
  fixedMinor: row.fixedMinor,
  tiers: row.tiers,
  roundingMode: row.roundingMode,
  roundingIncrementMinor: row.roundingIncrementMinor,
  displayPolicy: row.displayPolicy,
  allowNegativeMargin: row.allowNegativeMargin,
  enabled: row.enabled,
  validFrom: row.validFrom?.toISOString() ?? null,
  validUntil: row.validUntil?.toISOString() ?? null,
});

/** Storage for commercial pricing rules. Writes and their audit rows commit together. */
@Injectable()
export class PricingRuleRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditRepository,
  ) {}

  async listPage(
    filters: PricingRuleListFilters,
    params: PricingRulePageParams,
  ): Promise<CursorRow<PricingRuleRow>[]> {
    const conditions: SQL[] = [];
    if (filters.scope) conditions.push(eq(pricingRules.scope, filters.scope));
    if (filters.kind) conditions.push(eq(pricingRules.kind, filters.kind));
    if (filters.enabled !== undefined) {
      conditions.push(eq(pricingRules.enabled, filters.enabled));
    }
    if (filters.q) {
      const pattern = `%${filters.q.replace(/[\\%_]/g, (match) => `\\${match}`)}%`;
      conditions.push(
        or(ilike(pricingRules.name, pattern), ilike(pricingRules.scopeValue, pattern))!,
      );
    }
    if (params.cursor) {
      conditions.push(
        afterDesc(pricingRules.createdAt, pricingRules.id, params.cursor, "timestamptz"),
      );
    }

    const rows = await this.db
      .select({
        rule: pricingRules,
        cursorKey: timestampCursorKey(pricingRules.createdAt),
      })
      .from(pricingRules)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(pricingRules.createdAt), desc(pricingRules.id))
      .limit(params.limit + 1);

    return rows.map(({ rule, cursorKey }) => ({ ...rule, cursorKey }));
  }

  async findById(id: string): Promise<PricingRuleRow | undefined> {
    if (!isUuid(id)) return undefined;
    const [row] = await this.db.select().from(pricingRules).where(eq(pricingRules.id, id)).limit(1);
    return row;
  }

  /** All enabled rules for evaluation; disabled rows stay visible only in the admin list. */
  async listEnabled(): Promise<PricingRuleRow[]> {
    return this.db
      .select()
      .from(pricingRules)
      .where(eq(pricingRules.enabled, true))
      .orderBy(desc(pricingRules.createdAt), desc(pricingRules.id));
  }

  async create(input: PricingRuleWriteInput, actorUserId: string): Promise<PricingRuleRow> {
    try {
      return await withRequestTransaction(this.db, async (tx) => {
        const [created] = await tx
          .insert(pricingRules)
          .values({
            ...input,
            createdByUserId: actorUserId,
          })
          .returning();
        await this.recordAudit(tx, {
          actorUserId,
          action: "pricing_rule.created",
          row: created,
          before: null,
        });
        return created;
      });
    } catch (error) {
      return throwPostgresError(error);
    }
  }

  async update(
    id: string,
    input: PricingRuleWriteInput,
    actorUserId: string,
  ): Promise<PricingRuleRow | undefined> {
    if (!isUuid(id)) return undefined;
    try {
      return await withRequestTransaction(this.db, async (tx) => {
        const [existing] = await tx
          .select()
          .from(pricingRules)
          .where(eq(pricingRules.id, id))
          .for("update")
          .limit(1);
        if (!existing) return undefined;
        const [row] = await tx
          .update(pricingRules)
          .set({ ...input, updatedAt: new Date() })
          .where(eq(pricingRules.id, id))
          .returning();
        await this.recordAudit(tx, {
          actorUserId,
          action: "pricing_rule.updated",
          row,
          before: ruleSummary(existing),
        });
        return row;
      });
    } catch (error) {
      return throwPostgresError(error);
    }
  }

  private async recordAudit(
    tx: Transaction,
    input: {
      actorUserId: string;
      action: string;
      row: PricingRuleRow;
      before: Record<string, unknown> | null;
    },
  ): Promise<void> {
    await this.audit.record(tx as AuditExecutor, {
      actor: { userId: input.actorUserId },
      action: input.action,
      entityType: "pricing_rule",
      entityId: input.row.id,
      before: input.before,
      after: ruleSummary(input.row),
    });
  }
}

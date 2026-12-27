import { Inject, Injectable } from "@nestjs/common";
import { and, eq, isNull, sql, type SQL } from "drizzle-orm";
import { featureFlags, suppliers, type Database, type FeatureFlag } from "@hotel-booking/db";
import { throwPostgresError } from "../../common/errors/postgres-errors";
import { isUuid } from "../../common/utils/uuid";
import { DATABASE } from "../postgres.database";
import { withRequestTransaction } from "../request-transaction";
import { AuditRepository } from "./audit.repository";

export type { FeatureFlag } from "@hotel-booking/db";

export type FeatureFlagChange = {
  key: string;
  /** Null targets the platform-wide row for the key. */
  supplierId: string | null;
  enabled: boolean;
  reason: string | null;
};

const flagSummary = (flag: FeatureFlag) => ({
  key: flag.key,
  supplierId: flag.supplierId,
  enabled: flag.enabled,
  reason: flag.reason,
});

const scopeCondition = (key: string, supplierId: string | null): SQL => {
  const keyCondition = eq(featureFlags.key, key);
  return supplierId === null
    ? and(keyCondition, isNull(featureFlags.supplierId))!
    : and(keyCondition, eq(featureFlags.supplierId, supplierId))!;
};

/**
 * Durable feature flags and kill switches. A flag is addressed by key plus optional supplier;
 * updates take a short transaction lock per scope (supplier row first, then a transaction-scoped
 * advisory lock for the key/scope) so concurrent toggles serialize cleanly and every change commits
 * with its audit entry.
 */
@Injectable()
export class FeatureFlagRepository {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly audit: AuditRepository,
  ) {}

  async findByKey(key: string, supplierId: string | null): Promise<FeatureFlag | undefined> {
    if (supplierId !== null && !isUuid(supplierId)) return undefined;
    const [row] = await this.db
      .select()
      .from(featureFlags)
      .where(scopeCondition(key, supplierId))
      .limit(1);
    return row;
  }

  async listByKey(key: string): Promise<FeatureFlag[]> {
    return this.db.select().from(featureFlags).where(eq(featureFlags.key, key));
  }

  async setFlag(
    input: FeatureFlagChange,
    actorUserId: string | null,
  ): Promise<FeatureFlag | undefined> {
    if (input.supplierId !== null && !isUuid(input.supplierId)) return undefined;
    try {
      return await withRequestTransaction(this.db, async (tx) => {
        if (input.supplierId !== null) {
          const [supplier] = await tx
            .select({ id: suppliers.id })
            .from(suppliers)
            .where(eq(suppliers.id, input.supplierId))
            .for("update")
            .limit(1);
          if (!supplier) return undefined;
        }

        const lockScope = `${input.key}:${input.supplierId ?? "global"}`;
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockScope}))`);

        const [existing] = await tx
          .select()
          .from(featureFlags)
          .where(scopeCondition(input.key, input.supplierId))
          .for("update")
          .limit(1);

        const now = new Date();
        let saved: FeatureFlag;
        if (existing) {
          const [row] = await tx
            .update(featureFlags)
            .set({ enabled: input.enabled, reason: input.reason, updatedAt: now })
            .where(eq(featureFlags.id, existing.id))
            .returning();
          saved = row;
        } else {
          const [row] = await tx
            .insert(featureFlags)
            .values({
              key: input.key,
              supplierId: input.supplierId,
              enabled: input.enabled,
              reason: input.reason,
              updatedAt: now,
            })
            .returning();
          saved = row;
        }

        await this.audit.record(tx, {
          actor:
            actorUserId === null
              ? { userId: null, systemName: "feature-flags" }
              : { userId: actorUserId },
          action: "feature_flag.updated",
          entityType: "feature_flag",
          entityId: saved.id,
          before: existing ? flagSummary(existing) : null,
          after: flagSummary(saved),
          reason: input.reason,
        });
        return saved;
      });
    } catch (error) {
      return throwPostgresError(error);
    }
  }
}

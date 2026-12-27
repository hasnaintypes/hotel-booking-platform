import { Inject, Injectable } from "@nestjs/common";
import { and, asc, eq, inArray, lte, or } from "drizzle-orm";
import type { SupplierEffectOutcome, SupplierEffectType } from "@hotel-booking/contracts";
import { supplierEffects, type Database, type SupplierEffect } from "@hotel-booking/db";
import { throwPostgresError } from "../../common/errors/postgres-errors";
import { DATABASE } from "../postgres.database";
import { withRequestTransaction } from "../request-transaction";

export type { SupplierEffect } from "@hotel-booking/db";

export type SupplierEffectBeginInput = {
  idempotencyKey: string;
  effectType: SupplierEffectType;
  supplierId: string;
  environment: "sandbox" | "production";
  clientReference: string;
  requestHash: string;
};

export type SupplierEffectBeginResult =
  | { kind: "begun"; effect: SupplierEffect }
  | { kind: "replay"; effect: SupplierEffect }
  | { kind: "conflict"; effect: SupplierEffect };

export type SupplierEffectResolution = {
  outcome: SupplierEffectOutcome;
  response?: unknown;
  externalRef?: string | null;
  at: Date;
};

/**
 * PostgreSQL effect ledger for supplier mutations. `begin` writes the pending row before the
 * supplier call; a matching idempotency key replays or conflicts, and `resolve` is conditional on
 * the row still being unresolved so two reconcilers cannot overwrite each other's decision.
 */
@Injectable()
export class SupplierEffectsRepository {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  async findByIdempotencyKey(idempotencyKey: string): Promise<SupplierEffect | undefined> {
    const [row] = await this.db
      .select()
      .from(supplierEffects)
      .where(eq(supplierEffects.idempotencyKey, idempotencyKey))
      .limit(1);
    return row;
  }

  async begin(input: SupplierEffectBeginInput): Promise<SupplierEffectBeginResult> {
    try {
      return await withRequestTransaction(this.db, async (tx) => {
        const [inserted] = await tx
          .insert(supplierEffects)
          .values({
            idempotencyKey: input.idempotencyKey,
            effectType: input.effectType,
            supplierId: input.supplierId,
            environment: input.environment,
            clientReference: input.clientReference,
            requestHash: input.requestHash,
            outcome: "pending",
            attempts: 1,
          })
          .onConflictDoNothing({ target: supplierEffects.idempotencyKey })
          .returning();
        if (inserted) {
          return { kind: "begun", effect: inserted } as const;
        }

        const [existing] = await tx
          .select()
          .from(supplierEffects)
          .where(eq(supplierEffects.idempotencyKey, input.idempotencyKey))
          .for("update")
          .limit(1);
        if (!existing) {
          throw new Error("Supplier effect could not be read after an idempotency conflict");
        }
        const matches =
          existing.effectType === input.effectType &&
          existing.supplierId === input.supplierId &&
          existing.environment === input.environment &&
          existing.clientReference === input.clientReference &&
          existing.requestHash === input.requestHash;
        return matches
          ? ({ kind: "replay", effect: existing } as const)
          : ({ kind: "conflict", effect: existing } as const);
      });
    } catch (error) {
      return throwPostgresError(error);
    }
  }

  /** Resolves a pending/unknown effect; an already resolved row is left untouched. */
  async resolve(
    id: string,
    resolution: SupplierEffectResolution,
  ): Promise<SupplierEffect | undefined> {
    const terminal = resolution.outcome === "succeeded" || resolution.outcome === "failed";
    const [row] = await this.db
      .update(supplierEffects)
      .set({
        outcome: resolution.outcome,
        response: resolution.response === undefined ? null : resolution.response,
        externalRef: resolution.externalRef ?? null,
        resolvedAt: terminal ? resolution.at : null,
        updatedAt: resolution.at,
      })
      .where(
        and(eq(supplierEffects.id, id), inArray(supplierEffects.outcome, ["pending", "unknown"])),
      )
      .returning();
    return row;
  }

  /** Unknown outcomes plus pending rows older than `staleBefore`, oldest first. */
  async listUnresolved(staleBefore: Date, limit: number): Promise<SupplierEffect[]> {
    return this.db
      .select()
      .from(supplierEffects)
      .where(
        or(
          eq(supplierEffects.outcome, "unknown"),
          and(eq(supplierEffects.outcome, "pending"), lte(supplierEffects.updatedAt, staleBefore)),
        ),
      )
      .orderBy(asc(supplierEffects.updatedAt), asc(supplierEffects.id))
      .limit(limit);
  }
}

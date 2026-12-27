import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { suppliers } from "./suppliers.js";

/**
 * The supplier effect ledger. Every mutating supplier call (`book` or `cancel`) is recorded by its
 * idempotency key before the call is made, so a retry can replay a stored result and a crash or
 * timeout leaves an `unknown`/stale `pending` row for reconciliation instead of a duplicate call.
 */
export const supplierEffects = pgTable(
  "supplier_effects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Caller-supplied idempotency key; unique across the ledger. */
    idempotencyKey: text("idempotency_key").notNull(),
    effectType: text("effect_type").notNull(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    environment: text("environment").notNull(),
    /** Stable supplier-facing reference used to look the effect up during reconciliation. */
    clientReference: text("client_reference").notNull(),
    /** SHA-256 of the canonical request; a different payload for the same key is a conflict. */
    requestHash: text("request_hash").notNull(),
    outcome: text("outcome").notNull().default("pending"),
    /** Stored supplier response after a successful mutation, replayed without another call. */
    response: jsonb("response"),
    /** Supplier-side booking reference once known. */
    externalRef: text("external_ref"),
    attempts: integer("attempts").notNull().default(0),
    resolvedAt: timestamp("resolved_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("supplier_effects_idempotency_key_unique").on(table.idempotencyKey),
    check("supplier_effects_effect_type_check", sql`${table.effectType} in ('book', 'cancel')`),
    check(
      "supplier_effects_environment_check",
      sql`${table.environment} in ('sandbox', 'production')`,
    ),
    check(
      "supplier_effects_outcome_check",
      sql`${table.outcome} in ('pending', 'succeeded', 'failed', 'unknown')`,
    ),
    check(
      "supplier_effects_client_reference_check",
      sql`length(${table.clientReference}) between 1 and 200`,
    ),
    check("supplier_effects_request_hash_check", sql`${table.requestHash} ~ '^[0-9a-f]{64}$'`),
    check(
      "supplier_effects_external_ref_check",
      sql`${table.externalRef} is null or length(${table.externalRef}) between 1 and 200`,
    ),
    check("supplier_effects_attempts_check", sql`${table.attempts} >= 0`),
    check(
      "supplier_effects_resolved_at_check",
      sql`(${table.outcome} in ('pending', 'unknown') and ${table.resolvedAt} is null) or (${table.outcome} in ('succeeded', 'failed') and ${table.resolvedAt} is not null)`,
    ),
    index("supplier_effects_unresolved_idx").on(table.outcome, table.updatedAt),
    index("supplier_effects_supplier_idx").on(table.supplierId, table.environment),
  ],
);

export type SupplierEffect = typeof supplierEffects.$inferSelect;
export type NewSupplierEffect = typeof supplierEffects.$inferInsert;

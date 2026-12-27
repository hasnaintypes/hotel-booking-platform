import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { suppliers } from "./suppliers.js";

/**
 * Durable feature flags and operational kill switches. A row with `supplier_id IS NULL` is the
 * platform-wide setting for the key; a row bound to a supplier overrides it for that supplier
 * only. The partial unique indexes guarantee at most one row per scope.
 */
export const featureFlags = pgTable(
  "feature_flags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Namespaced flag key, for example `supplier.mutation_kill_switch`. */
    key: text("key").notNull(),
    /** Null for a global flag; otherwise the supplier the override applies to. */
    supplierId: uuid("supplier_id").references(() => suppliers.id, { onDelete: "cascade" }),
    /** For the mutation kill switch, `true` means mutations are blocked. */
    enabled: boolean("enabled").notNull().default(false),
    reason: text("reason"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("feature_flags_key_check", sql`${table.key} ~ '^[a-z][a-z0-9_.-]{1,79}$'`),
    check(
      "feature_flags_reason_check",
      sql`${table.reason} is null or length(${table.reason}) <= 500`,
    ),
    uniqueIndex("feature_flags_global_key_unique")
      .on(table.key)
      .where(sql`${table.supplierId} is null`),
    uniqueIndex("feature_flags_supplier_key_unique")
      .on(table.supplierId, table.key)
      .where(sql`${table.supplierId} is not null`),
    index("feature_flags_supplier_idx").on(table.supplierId),
  ],
);

export type FeatureFlag = typeof featureFlags.$inferSelect;
export type NewFeatureFlag = typeof featureFlags.$inferInsert;

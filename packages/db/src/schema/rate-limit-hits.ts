import { sql } from "drizzle-orm";
import { check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * DB-backed throttler counters. One row per generated throttle key; `increment` is a single
 * atomic upsert using the database clock so a limit holds across every API instance sharing the
 * database. Expired rows are removed by the platform cleanup job.
 */
export const rateLimitHits = pgTable(
  "rate_limit_hits",
  {
    key: text("key").primaryKey(),
    totalHits: integer("total_hits").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    blockExpiresAt: timestamp("block_expires_at", { withTimezone: true, mode: "date" }),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("rate_limit_hits_total_hits_check", sql`${table.totalHits} >= 0`),
    index("rate_limit_hits_expires_at_idx").on(table.expiresAt),
    index("rate_limit_hits_block_expires_at_idx").on(table.blockExpiresAt),
  ],
);

export type RateLimitHit = typeof rateLimitHits.$inferSelect;
export type NewRateLimitHit = typeof rateLimitHits.$inferInsert;

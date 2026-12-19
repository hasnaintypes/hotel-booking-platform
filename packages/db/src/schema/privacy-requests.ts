import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users.js";

/**
 * Bookkeeping for data-subject export and deletion requests. The API records the request in the
 * same transaction that writes the outbox job; the worker updates the row when the heavy work
 * completes (or fails), so completion is auditable and repeat requests are idempotent.
 *
 * Only one request of each kind may be pending per account. The partial unique index is the
 * database-level guard against two concurrent clicks enqueuing duplicate work.
 */
export const privacyRequests = pgTable(
  "privacy_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"export" | "deletion">().notNull(),
    status: text("status").$type<"pending" | "completed" | "failed">().notNull().default("pending"),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    result: jsonb("result"),
    error: text("error"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("privacy_requests_kind_check", sql`${table.kind} in ('export', 'deletion')`),
    check(
      "privacy_requests_status_check",
      sql`${table.status} in ('pending', 'completed', 'failed')`,
    ),
    check(
      "privacy_requests_result_check",
      sql`${table.result} is null or jsonb_typeof(${table.result}) = 'object'`,
    ),
    uniqueIndex("privacy_requests_pending_unique")
      .on(table.userId, table.kind)
      .where(sql`${table.status} = 'pending'`),
    index("privacy_requests_user_kind_requested_idx").on(
      table.userId,
      table.kind,
      table.requestedAt,
    ),
  ],
);

export type PrivacyRequest = typeof privacyRequests.$inferSelect;
export type NewPrivacyRequest = typeof privacyRequests.$inferInsert;

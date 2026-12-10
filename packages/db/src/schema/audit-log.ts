import { sql } from "drizzle-orm";
import { check, index, inet, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./users.js";

/**
 * One privileged action, recorded for the operators who have to explain it later: a booking state
 * change, a refund, a role change, a reconciliation decision, a hotel change or a dead-letter
 * operation. Rows are entity-generic on purpose — a new admin surface does not need a new table.
 *
 * The table is append-only: a database trigger rejects UPDATE, DELETE and TRUNCATE, so history
 * cannot be rewritten by application code. `before`/`after` hold a small, redacted summary of the
 * change, never a whole row and never a secret.
 */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The signed-in operator, or null for a system job. */
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
    /** The actor's role at the time, or "system" when no user caused the change. */
    actorRole: text("actor_role"),
    /** Namespaced verb, for example `booking.cancelled` or `user.role_changed`. */
    action: text("action").notNull(),
    /** What kind of thing changed, for example `booking`, `user`, `hotel`. */
    entityType: text("entity_type").notNull(),
    /** The changed row's id; text so the table is not tied to uuid entities. */
    entityId: text("entity_id"),
    /** Redacted summary before the change; null for a creation. */
    before: jsonb("before"),
    /** Redacted summary after the change. */
    after: jsonb("after"),
    reason: text("reason"),
    requestId: text("request_id"),
    ip: inet("ip"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("audit_log_action_check", sql`length(${table.action}) > 0`),
    check("audit_log_entity_type_check", sql`length(${table.entityType}) > 0`),
    check(
      "audit_log_before_check",
      sql`${table.before} is null or jsonb_typeof(${table.before}) = 'object'`,
    ),
    check(
      "audit_log_after_check",
      sql`${table.after} is null or jsonb_typeof(${table.after}) = 'object'`,
    ),
    index("audit_log_created_at_id_idx").on(table.createdAt, table.id),
    index("audit_log_action_created_at_id_idx").on(table.action, table.createdAt, table.id),
    index("audit_log_entity_created_at_id_idx").on(
      table.entityType,
      table.entityId,
      table.createdAt,
      table.id,
    ),
    index("audit_log_actor_created_at_id_idx").on(table.actorUserId, table.createdAt, table.id),
    index("audit_log_request_idx").on(table.requestId),
  ],
);

export type AuditLog = typeof auditLog.$inferSelect;
export type NewAuditLog = typeof auditLog.$inferInsert;

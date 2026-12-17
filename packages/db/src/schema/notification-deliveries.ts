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
import { bookings } from "./bookings.js";
import { users } from "./users.js";

/**
 * One queued or delivered email, keyed by the stable message key that identifies the business
 * event. A unique `message_key` is the duplicate-suppression primitive: an at-least-once job
 * delivery claims the row once and a redelivery of a terminal row is a no-op.
 *
 * Rendered HTML and PDF bytes are never stored here; the row keeps the inputs (booking id, user
 * id, template, locale) so the message can be re-rendered if it has to be resent.
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    messageKey: text("message_key").notNull(),
    category: text("category").notNull().default("transactional"),
    template: text("template").notNull(),
    recipient: text("recipient").notNull(),
    status: text("status").notNull().default("pending"),
    provider: text("provider"),
    providerMessageId: text("provider_message_id"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    metadata: jsonb("metadata")
      .notNull()
      .default(sql`'{}'::jsonb`),
    sentAt: timestamp("sent_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "notification_deliveries_message_key_check",
      sql`length(${table.messageKey}) between 1 and 200`,
    ),
    check(
      "notification_deliveries_category_check",
      sql`${table.category} in ('transactional', 'marketing')`,
    ),
    check(
      "notification_deliveries_status_check",
      sql`${table.status} in ('pending', 'sent', 'failed', 'bounced', 'suppressed')`,
    ),
    check("notification_deliveries_attempts_check", sql`${table.attempts} >= 0`),
    check(
      "notification_deliveries_metadata_check",
      sql`jsonb_typeof(${table.metadata}) = 'object'`,
    ),
    uniqueIndex("notification_deliveries_message_key_unique").on(table.messageKey),
    index("notification_deliveries_status_created_idx").on(table.status, table.createdAt),
    index("notification_deliveries_booking_idx").on(table.bookingId),
    index("notification_deliveries_user_idx").on(table.userId),
  ],
);

export type NotificationDelivery = typeof notificationDeliveries.$inferSelect;
export type NewNotificationDelivery = typeof notificationDeliveries.$inferInsert;

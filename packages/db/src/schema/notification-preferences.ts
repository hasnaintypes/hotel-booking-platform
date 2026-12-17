import { pgTable, timestamp, uuid, boolean } from "drizzle-orm/pg-core";
import { users } from "./users.js";

/**
 * Consent state for optional mail. Transactional mail ignores this row by design; only
 * `category = 'marketing'` sends consult `marketing_opt_in` and `unsubscribed_at`.
 */
export const notificationPreferences = pgTable("notification_preferences", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  marketingOptIn: boolean("marketing_opt_in").notNull().default(false),
  unsubscribedAt: timestamp("unsubscribed_at", { withTimezone: true, mode: "date" }),
  updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
});

export type NotificationPreference = typeof notificationPreferences.$inferSelect;
export type NewNotificationPreference = typeof notificationPreferences.$inferInsert;

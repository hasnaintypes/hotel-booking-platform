import { sql } from "drizzle-orm";
import { check, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * Addresses a provider has told us are undeliverable (hard bounce) or complained about. The send
 * path skips a suppressed address for every category, so a bounced mailbox is never retried.
 */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    email: text("email").primaryKey(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("email_suppressions_email_check", sql`length(${table.email}) between 3 and 254`),
    check("email_suppressions_reason_check", sql`length(${table.reason}) between 1 and 200`),
  ],
);

export type EmailSuppression = typeof emailSuppressions.$inferSelect;
export type NewEmailSuppression = typeof emailSuppressions.$inferInsert;

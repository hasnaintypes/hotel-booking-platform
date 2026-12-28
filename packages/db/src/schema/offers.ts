import { sql } from "drizzle-orm";
import {
  char,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { currencies } from "./currencies.js";
import { inventorySource } from "./enums.js";
import { hotels } from "./hotels.js";
import { users } from "./users.js";

/**
 * A frozen, bookable price for one stay, regardless of where the inventory came from. Managed
 * offers are computed from the hotel's own rate until M8 adds real room inventory; supplier
 * offers arrive through the supplier-kit abstraction in M4.
 *
 * `price_snapshot` and `cancellation_policy_snapshot` are the selected terms the guest will be
 * charged under, copied onto the booking when it is created. `rate_options` keeps the alternatives
 * the provider returned so an admin can see what was offered without calling the provider again.
 *
 * Quote lifecycle state (M4-07): supplier quotes keep their opaque rate key and net amount
 * internally so `checkRate` can re-price them. `quote_status`, `quote_checked_at`, `quote_version`
 * and `pending_quote` track the last re-check: a changed supplier price is held in `pending_quote`
 * until the guest accepts it, and `quote_version` guards optimistic updates.
 */
export const offers = pgTable(
  "offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: inventorySource("source").notNull().default("managed"),
    supplierId: text("supplier_id"),
    supplierOfferId: text("supplier_offer_id"),
    /** Opaque supplier rate key used for checkRate; never exposed to guests or logged. */
    supplierRateKey: text("supplier_rate_key"),
    /** Supplier net amount in minor units; the selling price snapshot is computed from it. */
    supplierNetAmountMinor: integer("supplier_net_amount_minor"),
    hotelId: uuid("hotel_id")
      .notNull()
      .references(() => hotels.id, { onDelete: "restrict" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    checkIn: date("check_in", { mode: "date" }).notNull(),
    checkOut: date("check_out", { mode: "date" }).notNull(),
    adultCount: smallint("adult_count").notNull(),
    childCount: smallint("child_count").notNull().default(0),
    currencyCode: char("currency_code", { length: 3 })
      .notNull()
      .default("GBP")
      .references(() => currencies.code, { onDelete: "restrict" }),
    totalAmountMinor: integer("total_amount_minor").notNull(),
    priceSnapshot: jsonb("price_snapshot").notNull(),
    cancellationPolicySnapshot: jsonb("cancellation_policy_snapshot").notNull(),
    rateOptions: jsonb("rate_options")
      .notNull()
      .default(sql`'[]'::jsonb`),
    selectedRateOptionId: text("selected_rate_option_id").notNull(),
    /** Provider payload or version markers needed for support; never guest-facing. */
    metadata: jsonb("metadata")
      .notNull()
      .default(sql`'{}'::jsonb`),
    /** After this instant the offer can no longer be booked. */
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
    /** Quote lifecycle: active, price_changed (pending acceptance) or sold_out. */
    quoteStatus: text("quote_status").notNull().default("active"),
    /** When the quote was last checked against the provider; null until first checked. */
    quoteCheckedAt: timestamp("quote_checked_at", { withTimezone: true, mode: "date" }),
    /** Incremented on every refresh for optimistic concurrency. */
    quoteVersion: integer("quote_version").notNull().default(1),
    /** Proposed terms from a price-drift check, held until the guest accepts them. */
    pendingQuote: jsonb("pending_quote"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check("offers_stay_dates_check", sql`${table.checkOut} > ${table.checkIn}`),
    check("offers_adult_count_check", sql`${table.adultCount} between 1 and 50`),
    check("offers_child_count_check", sql`${table.childCount} between 0 and 50`),
    check("offers_total_amount_check", sql`${table.totalAmountMinor} >= 0`),
    check("offers_currency_code_check", sql`${table.currencyCode} ~ '^[A-Z]{3}$'`),
    check("offers_price_snapshot_check", sql`jsonb_typeof(${table.priceSnapshot}) = 'object'`),
    check(
      "offers_cancellation_policy_snapshot_check",
      sql`jsonb_typeof(${table.cancellationPolicySnapshot}) = 'object'`,
    ),
    check("offers_rate_options_check", sql`jsonb_typeof(${table.rateOptions}) = 'array'`),
    check(
      "offers_selected_rate_option_check",
      sql`length(${table.selectedRateOptionId}) between 1 and 100`,
    ),
    check("offers_metadata_check", sql`jsonb_typeof(${table.metadata}) = 'object'`),
    check("offers_expires_at_check", sql`${table.expiresAt} > ${table.createdAt}`),
    check(
      "offers_supplier_net_amount_check",
      sql`${table.supplierNetAmountMinor} is null or ${table.supplierNetAmountMinor} >= 0`,
    ),
    check(
      "offers_quote_status_check",
      sql`${table.quoteStatus} in ('active', 'price_changed', 'sold_out')`,
    ),
    check("offers_quote_version_check", sql`${table.quoteVersion} >= 1`),
    check(
      "offers_pending_quote_check",
      sql`${table.pendingQuote} is null or jsonb_typeof(${table.pendingQuote}) = 'object'`,
    ),
    check(
      "offers_supplier_fields_check",
      sql`(
        (${table.source} = 'managed'
          and ${table.supplierId} is null
          and ${table.supplierOfferId} is null
          and ${table.supplierRateKey} is null
          and ${table.supplierNetAmountMinor} is null)
        or (${table.source} = 'supplier'
          and ${table.supplierId} is not null
          and ${table.supplierOfferId} is not null
          and ${table.supplierRateKey} is not null
          and ${table.supplierNetAmountMinor} is not null)
      )`,
    ),
    // Rate keys may legitimately repeat across guests or repeated searches; uniqueness is not a
    // quote invariant. The index still speeds up support lookups by supplier reference.
    index("offers_supplier_reference_idx")
      .on(table.supplierId, table.supplierOfferId)
      .where(sql`${table.source} = 'supplier'`),
    index("offers_hotel_check_in_idx").on(table.hotelId, table.checkIn),
    index("offers_created_by_idx").on(table.createdByUserId),
    index("offers_expires_at_idx").on(table.expiresAt),
  ],
);

export type Offer = typeof offers.$inferSelect;
export type NewOffer = typeof offers.$inferInsert;

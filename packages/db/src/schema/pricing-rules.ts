import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./users.js";

/**
 * Commercial markup rules evaluated in deterministic precedence order (hotel > agency > supplier >
 * market, then priority, then id). A quote freezes the winning rule id and the full rule trace in
 * its immutable price snapshot, so changing a rule later never changes an issued quote.
 */
export const pricingRules = pgTable(
  "pricing_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    scope: text("scope").notNull(),
    /** Market code, supplier id, agency id or hotel id depending on `scope`. */
    scopeValue: text("scope_value").notNull(),
    kind: text("kind").notNull(),
    priority: integer("priority").notNull().default(0),
    /** Selling currency; GBP is the only currency until FX quote locks arrive in M7. */
    currencyCode: text("currency_code").notNull().default("GBP"),
    percentBps: integer("percent_bps"),
    fixedMinor: integer("fixed_minor"),
    tiers: jsonb("tiers")
      .notNull()
      .default(sql`'[]'::jsonb`),
    roundingMode: text("rounding_mode").notNull().default("half-up"),
    roundingIncrementMinor: integer("rounding_increment_minor").notNull().default(1),
    displayPolicy: jsonb("display_policy")
      .notNull()
      .default(sql`'{"taxes":"separate","fees":"separate"}'::jsonb`),
    allowNegativeMargin: boolean("allow_negative_margin").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    validFrom: timestamp("valid_from", { withTimezone: true, mode: "date" }),
    validUntil: timestamp("valid_until", { withTimezone: true, mode: "date" }),
    createdByUserId: uuid("created_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "pricing_rules_scope_check",
      sql`${table.scope} in ('market', 'supplier', 'agency', 'hotel')`,
    ),
    check("pricing_rules_kind_check", sql`${table.kind} in ('percent', 'fixed', 'tiered')`),
    check("pricing_rules_name_check", sql`length(trim(${table.name})) between 1 and 120`),
    check(
      "pricing_rules_scope_value_check",
      sql`length(trim(${table.scopeValue})) between 1 and 120`,
    ),
    check("pricing_rules_priority_check", sql`${table.priority} between 0 and 1000`),
    check("pricing_rules_currency_check", sql`${table.currencyCode} = 'GBP'`),
    check(
      "pricing_rules_percent_bps_check",
      sql`${table.percentBps} is null or ${table.percentBps} between -100000 and 100000`,
    ),
    check(
      "pricing_rules_fixed_minor_check",
      sql`${table.fixedMinor} is null or ${table.fixedMinor} between -100000000 and 100000000`,
    ),
    check("pricing_rules_tiers_check", sql`jsonb_typeof(${table.tiers}) = 'array'`),
    check(
      "pricing_rules_kind_shape_check",
      sql`(${table.kind} = 'percent' and ${table.percentBps} is not null and ${table.fixedMinor} is null and jsonb_array_length(${table.tiers}) = 0) or (${table.kind} = 'fixed' and ${table.fixedMinor} is not null and ${table.percentBps} is null and jsonb_array_length(${table.tiers}) = 0) or (${table.kind} = 'tiered' and ${table.percentBps} is null and ${table.fixedMinor} is null and jsonb_array_length(${table.tiers}) between 1 and 20)`,
    ),
    check(
      "pricing_rules_negative_margin_check",
      sql`${table.allowNegativeMargin} or (coalesce(${table.percentBps}, 0) >= 0 and coalesce(${table.fixedMinor}, 0) >= 0)`,
    ),
    check(
      "pricing_rules_rounding_mode_check",
      sql`${table.roundingMode} in ('half-up', 'half-even', 'down', 'up')`,
    ),
    check(
      "pricing_rules_rounding_increment_check",
      sql`${table.roundingIncrementMinor} between 1 and 10000`,
    ),
    check(
      "pricing_rules_display_policy_check",
      sql`jsonb_typeof(${table.displayPolicy}) = 'object'`,
    ),
    check(
      "pricing_rules_validity_check",
      sql`${table.validFrom} is null or ${table.validUntil} is null or ${table.validFrom} < ${table.validUntil}`,
    ),
    index("pricing_rules_scope_idx").on(table.scope, table.scopeValue, table.enabled),
    index("pricing_rules_priority_idx").on(table.enabled, table.priority),
  ],
);

export type PricingRuleRow = typeof pricingRules.$inferSelect;
export type NewPricingRule = typeof pricingRules.$inferInsert;

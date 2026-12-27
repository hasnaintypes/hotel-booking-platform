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
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * A supplier integration that the platform may call. The row is the stable identity (key plus
 * adapter kind); per-environment configuration and encrypted credentials live in child rows so
 * sandbox and production never share switches or secrets.
 */
export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Stable code used in bookings, jobs and logs instead of the UUID. */
    key: text("key").notNull(),
    name: text("name").notNull(),
    /** Adapter factory kind resolved at startup; a concrete adapter registers under this kind. */
    adapterKind: text("adapter_kind").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("suppliers_key_unique").on(table.key),
    check("suppliers_key_check", sql`${table.key} ~ '^[a-z][a-z0-9_-]{1,63}$'`),
    check("suppliers_name_check", sql`length(trim(${table.name})) between 1 and 120`),
    check("suppliers_adapter_kind_check", sql`${table.adapterKind} ~ '^[a-z][a-z0-9_-]{1,63}$'`),
  ],
);

/**
 * One supplier's configuration for one environment. Live mode is explicit and only allowed for an
 * enabled production configuration; the API additionally refuses to enable it until every guard
 * (adapter registered, credentials decryptable, mutation safety flags) is satisfied.
 */
export const supplierConfigs = pgTable(
  "supplier_configs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    environment: text("environment").notNull(),
    enabled: boolean("enabled").notNull().default(false),
    liveMode: boolean("live_mode").notNull().default(false),
    settings: jsonb("settings")
      .notNull()
      .default(sql`'{}'::jsonb`),
    markets: jsonb("markets")
      .notNull()
      .default(sql`'[]'::jsonb`),
    currencies: jsonb("currencies")
      .notNull()
      .default(sql`'[]'::jsonb`),
    healthStatus: text("health_status").notNull().default("unknown"),
    lastHealthCheckAt: timestamp("last_health_check_at", { withTimezone: true, mode: "date" }),
    lastHealthError: text("last_health_error"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("supplier_configs_supplier_environment_unique").on(
      table.supplierId,
      table.environment,
    ),
    check(
      "supplier_configs_environment_check",
      sql`${table.environment} in ('sandbox', 'production')`,
    ),
    check(
      "supplier_configs_live_mode_requires_production_check",
      sql`not ${table.liveMode} or (${table.environment} = 'production' and ${table.enabled})`,
    ),
    check("supplier_configs_settings_check", sql`jsonb_typeof(${table.settings}) = 'object'`),
    check("supplier_configs_markets_check", sql`jsonb_typeof(${table.markets}) = 'array'`),
    check("supplier_configs_currencies_check", sql`jsonb_typeof(${table.currencies}) = 'array'`),
    check(
      "supplier_configs_health_status_check",
      sql`${table.healthStatus} in ('unknown', 'ok', 'degraded', 'down')`,
    ),
    check(
      "supplier_configs_last_health_error_check",
      sql`${table.lastHealthError} is null or length(${table.lastHealthError}) <= 500`,
    ),
    index("supplier_configs_supplier_idx").on(table.supplierId),
  ],
);

/**
 * AES-256-GCM encrypted supplier credentials. Only ciphertext, IV, auth tag and key id are stored;
 * there is no plaintext column. AAD binds supplier, environment and credential name so a row
 * cannot be replayed under another supplier or environment, while excluding version so rotation
 * can replace the active row without changing the plaintext boundary.
 */
export const supplierCredentials = pgTable(
  "supplier_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => suppliers.id, { onDelete: "cascade" }),
    environment: text("environment").notNull(),
    name: text("name").notNull(),
    keyId: text("key_id").notNull(),
    iv: text("iv").notNull(),
    ciphertext: text("ciphertext").notNull(),
    authTag: text("auth_tag").notNull(),
    status: text("status").notNull().default("active"),
    version: integer("version").notNull(),
    retiredAt: timestamp("retired_at", { withTimezone: true, mode: "date" }),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("supplier_credentials_name_version_unique").on(
      table.supplierId,
      table.environment,
      table.name,
      table.version,
    ),
    uniqueIndex("supplier_credentials_active_unique")
      .on(table.supplierId, table.environment, table.name)
      .where(sql`${table.status} = 'active'`),
    check(
      "supplier_credentials_environment_check",
      sql`${table.environment} in ('sandbox', 'production')`,
    ),
    check("supplier_credentials_name_check", sql`${table.name} ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'`),
    check("supplier_credentials_key_id_check", sql`length(${table.keyId}) between 1 and 64`),
    check("supplier_credentials_iv_check", sql`length(${table.iv}) > 0`),
    check("supplier_credentials_ciphertext_check", sql`length(${table.ciphertext}) > 0`),
    check("supplier_credentials_auth_tag_check", sql`length(${table.authTag}) > 0`),
    check("supplier_credentials_status_check", sql`${table.status} in ('active', 'retired')`),
    check("supplier_credentials_version_check", sql`${table.version} >= 1`),
    check(
      "supplier_credentials_retired_at_check",
      sql`(${table.status} = 'active' and ${table.retiredAt} is null) or (${table.status} = 'retired' and ${table.retiredAt} is not null)`,
    ),
    index("supplier_credentials_supplier_environment_idx").on(
      table.supplierId,
      table.environment,
      table.status,
    ),
  ],
);

export type Supplier = typeof suppliers.$inferSelect;
export type NewSupplier = typeof suppliers.$inferInsert;
export type SupplierConfig = typeof supplierConfigs.$inferSelect;
export type NewSupplierConfig = typeof supplierConfigs.$inferInsert;
export type SupplierCredential = typeof supplierCredentials.$inferSelect;
export type NewSupplierCredential = typeof supplierCredentials.$inferInsert;

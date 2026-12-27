CREATE TABLE "supplier_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"live_mode" boolean DEFAULT false NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"markets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"currencies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"health_status" text DEFAULT 'unknown' NOT NULL,
	"last_health_check_at" timestamp with time zone,
	"last_health_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_configs_environment_check" CHECK ("supplier_configs"."environment" in ('sandbox', 'production')),
	CONSTRAINT "supplier_configs_live_mode_requires_production_check" CHECK (not "supplier_configs"."live_mode" or ("supplier_configs"."environment" = 'production' and "supplier_configs"."enabled")),
	CONSTRAINT "supplier_configs_settings_check" CHECK (jsonb_typeof("supplier_configs"."settings") = 'object'),
	CONSTRAINT "supplier_configs_markets_check" CHECK (jsonb_typeof("supplier_configs"."markets") = 'array'),
	CONSTRAINT "supplier_configs_currencies_check" CHECK (jsonb_typeof("supplier_configs"."currencies") = 'array'),
	CONSTRAINT "supplier_configs_health_status_check" CHECK ("supplier_configs"."health_status" in ('unknown', 'ok', 'degraded', 'down')),
	CONSTRAINT "supplier_configs_last_health_error_check" CHECK ("supplier_configs"."last_health_error" is null or length("supplier_configs"."last_health_error") <= 500)
);
--> statement-breakpoint
CREATE TABLE "supplier_credentials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"name" text NOT NULL,
	"key_id" text NOT NULL,
	"iv" text NOT NULL,
	"ciphertext" text NOT NULL,
	"auth_tag" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer NOT NULL,
	"retired_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_credentials_environment_check" CHECK ("supplier_credentials"."environment" in ('sandbox', 'production')),
	CONSTRAINT "supplier_credentials_name_check" CHECK ("supplier_credentials"."name" ~ '^[A-Za-z][A-Za-z0-9_.-]{0,63}$'),
	CONSTRAINT "supplier_credentials_key_id_check" CHECK (length("supplier_credentials"."key_id") between 1 and 64),
	CONSTRAINT "supplier_credentials_iv_check" CHECK (length("supplier_credentials"."iv") > 0),
	CONSTRAINT "supplier_credentials_ciphertext_check" CHECK (length("supplier_credentials"."ciphertext") > 0),
	CONSTRAINT "supplier_credentials_auth_tag_check" CHECK (length("supplier_credentials"."auth_tag") > 0),
	CONSTRAINT "supplier_credentials_status_check" CHECK ("supplier_credentials"."status" in ('active', 'retired')),
	CONSTRAINT "supplier_credentials_version_check" CHECK ("supplier_credentials"."version" >= 1),
	CONSTRAINT "supplier_credentials_retired_at_check" CHECK (("supplier_credentials"."status" = 'active' and "supplier_credentials"."retired_at" is null) or ("supplier_credentials"."status" = 'retired' and "supplier_credentials"."retired_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "suppliers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name" text NOT NULL,
	"adapter_kind" text NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppliers_key_check" CHECK ("suppliers"."key" ~ '^[a-z][a-z0-9_-]{1,63}$'),
	CONSTRAINT "suppliers_name_check" CHECK (length(trim("suppliers"."name")) between 1 and 120),
	CONSTRAINT "suppliers_adapter_kind_check" CHECK ("suppliers"."adapter_kind" ~ '^[a-z][a-z0-9_-]{1,63}$')
);
--> statement-breakpoint
ALTER TABLE "supplier_configs" ADD CONSTRAINT "supplier_configs_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_credentials" ADD CONSTRAINT "supplier_credentials_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_configs_supplier_environment_unique" ON "supplier_configs" USING btree ("supplier_id","environment");--> statement-breakpoint
CREATE INDEX "supplier_configs_supplier_idx" ON "supplier_configs" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credentials_name_version_unique" ON "supplier_credentials" USING btree ("supplier_id","environment","name","version");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_credentials_active_unique" ON "supplier_credentials" USING btree ("supplier_id","environment","name") WHERE "supplier_credentials"."status" = 'active';--> statement-breakpoint
CREATE INDEX "supplier_credentials_supplier_environment_idx" ON "supplier_credentials" USING btree ("supplier_id","environment","status");--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_key_unique" ON "suppliers" USING btree ("key");
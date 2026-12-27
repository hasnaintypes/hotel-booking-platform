CREATE TABLE "feature_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"supplier_id" uuid,
	"enabled" boolean DEFAULT false NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feature_flags_key_check" CHECK ("feature_flags"."key" ~ '^[a-z][a-z0-9_.-]{1,79}$'),
	CONSTRAINT "feature_flags_reason_check" CHECK ("feature_flags"."reason" is null or length("feature_flags"."reason") <= 500)
);
--> statement-breakpoint
CREATE TABLE "supplier_effects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"idempotency_key" text NOT NULL,
	"effect_type" text NOT NULL,
	"supplier_id" uuid NOT NULL,
	"environment" text NOT NULL,
	"client_reference" text NOT NULL,
	"request_hash" text NOT NULL,
	"outcome" text DEFAULT 'pending' NOT NULL,
	"response" jsonb,
	"external_ref" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "supplier_effects_effect_type_check" CHECK ("supplier_effects"."effect_type" in ('book', 'cancel')),
	CONSTRAINT "supplier_effects_environment_check" CHECK ("supplier_effects"."environment" in ('sandbox', 'production')),
	CONSTRAINT "supplier_effects_outcome_check" CHECK ("supplier_effects"."outcome" in ('pending', 'succeeded', 'failed', 'unknown')),
	CONSTRAINT "supplier_effects_client_reference_check" CHECK (length("supplier_effects"."client_reference") between 1 and 200),
	CONSTRAINT "supplier_effects_request_hash_check" CHECK ("supplier_effects"."request_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "supplier_effects_external_ref_check" CHECK ("supplier_effects"."external_ref" is null or length("supplier_effects"."external_ref") between 1 and 200),
	CONSTRAINT "supplier_effects_attempts_check" CHECK ("supplier_effects"."attempts" >= 0),
	CONSTRAINT "supplier_effects_resolved_at_check" CHECK (("supplier_effects"."outcome" in ('pending', 'unknown') and "supplier_effects"."resolved_at" is null) or ("supplier_effects"."outcome" in ('succeeded', 'failed') and "supplier_effects"."resolved_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "supplier_effects" ADD CONSTRAINT "supplier_effects_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "feature_flags_global_key_unique" ON "feature_flags" USING btree ("key") WHERE "feature_flags"."supplier_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "feature_flags_supplier_key_unique" ON "feature_flags" USING btree ("supplier_id","key") WHERE "feature_flags"."supplier_id" is not null;--> statement-breakpoint
CREATE INDEX "feature_flags_supplier_idx" ON "feature_flags" USING btree ("supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "supplier_effects_idempotency_key_unique" ON "supplier_effects" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "supplier_effects_unresolved_idx" ON "supplier_effects" USING btree ("outcome","updated_at");--> statement-breakpoint
CREATE INDEX "supplier_effects_supplier_idx" ON "supplier_effects" USING btree ("supplier_id","environment");
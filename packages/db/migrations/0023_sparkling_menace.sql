ALTER TABLE "offers" DROP CONSTRAINT "offers_supplier_fields_check";--> statement-breakpoint
DROP INDEX "offers_supplier_reference_unique";--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "supplier_rate_key" text;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "supplier_net_amount_minor" integer;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "quote_status" text DEFAULT 'active' NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "quote_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "quote_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "offers" ADD COLUMN "pending_quote" jsonb;--> statement-breakpoint
UPDATE "offers"
SET
	"supplier_rate_key" = "supplier_offer_id",
	"supplier_net_amount_minor" = COALESCE(
		CASE
			WHEN jsonb_typeof("price_snapshot"->'pricing'->'netAmountMinor') = 'number'
				THEN ("price_snapshot" #>> '{pricing,netAmountMinor}')::integer
		END,
		CASE
			WHEN jsonb_typeof("price_snapshot"->'subtotalMinor') = 'number'
				THEN ("price_snapshot" ->> 'subtotalMinor')::integer
		END,
		"total_amount_minor"
	)
WHERE "source" = 'supplier';--> statement-breakpoint
UPDATE "offers" SET "quote_checked_at" = "created_at" WHERE "quote_checked_at" IS NULL;--> statement-breakpoint
CREATE INDEX "offers_supplier_reference_idx" ON "offers" USING btree ("supplier_id","supplier_offer_id") WHERE "offers"."source" = 'supplier';--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_supplier_net_amount_check" CHECK ("offers"."supplier_net_amount_minor" is null or "offers"."supplier_net_amount_minor" >= 0);--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_quote_status_check" CHECK ("offers"."quote_status" in ('active', 'price_changed', 'sold_out'));--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_quote_version_check" CHECK ("offers"."quote_version" >= 1);--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_pending_quote_check" CHECK ("offers"."pending_quote" is null or jsonb_typeof("offers"."pending_quote") = 'object');--> statement-breakpoint
ALTER TABLE "offers" ADD CONSTRAINT "offers_supplier_fields_check" CHECK ((
        ("offers"."source" = 'managed'
          and "offers"."supplier_id" is null
          and "offers"."supplier_offer_id" is null
          and "offers"."supplier_rate_key" is null
          and "offers"."supplier_net_amount_minor" is null)
        or ("offers"."source" = 'supplier'
          and "offers"."supplier_id" is not null
          and "offers"."supplier_offer_id" is not null
          and "offers"."supplier_rate_key" is not null
          and "offers"."supplier_net_amount_minor" is not null)
      ));
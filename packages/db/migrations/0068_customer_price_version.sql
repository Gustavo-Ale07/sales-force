CREATE TABLE "customer_price_version" (
	"customer_code" integer PRIMARY KEY NOT NULL,
	"price_table_version_id" integer NOT NULL,
	"valid_until" date NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by_account_id" uuid NOT NULL,
	CONSTRAINT "customer_price_version_version_chk" CHECK ("customer_price_version"."version" >= 1)
);
--> statement-breakpoint
ALTER TABLE "customer_price_version" ADD CONSTRAINT "customer_price_version_updated_by_account_id_account_id_fk" FOREIGN KEY ("updated_by_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_price_version_valid_until_idx" ON "customer_price_version" USING btree ("valid_until");--> statement-breakpoint
CREATE INDEX "customer_price_version_updated_by_idx" ON "customer_price_version" USING btree ("updated_by_account_id");
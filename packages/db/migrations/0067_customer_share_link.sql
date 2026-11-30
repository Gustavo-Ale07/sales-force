CREATE TABLE "customer_share_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"customer_code" integer NOT NULL,
	"created_by_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"opened_at" timestamp with time zone,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"order_id" uuid,
	CONSTRAINT "customer_share_link_hash_chk" CHECK ("customer_share_link"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "customer_share_link_expiry_chk" CHECK ("customer_share_link"."expires_at" > "customer_share_link"."created_at"),
	CONSTRAINT "customer_share_link_order_used_chk" CHECK ("customer_share_link"."order_id" is null or "customer_share_link"."used_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN "origin" text DEFAULT 'seller' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN "customer_share_link_id" uuid;--> statement-breakpoint
ALTER TABLE "customer_share_link" ADD CONSTRAINT "customer_share_link_created_by_account_id_account_id_fk" FOREIGN KEY ("created_by_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_share_link" ADD CONSTRAINT "customer_share_link_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_share_link_token_hash_uq" ON "customer_share_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "customer_share_link_customer_idx" ON "customer_share_link" USING btree ("customer_code","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "customer_share_link_order_idx" ON "customer_share_link" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "customer_share_link_created_by_idx" ON "customer_share_link" USING btree ("created_by_account_id");--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_customer_share_link_id_customer_share_link_id_fk" FOREIGN KEY ("customer_share_link_id") REFERENCES "public"."customer_share_link"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_origin_chk" CHECK ("sales_order"."origin" in ('seller', 'customer_link'));--> statement-breakpoint
ALTER TABLE "sales_order" ADD CONSTRAINT "sales_order_origin_link_chk" CHECK ("sales_order"."origin" <> 'customer_link' or "sales_order"."customer_share_link_id" is not null);
CREATE TABLE "order_preview_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"order_id" uuid NOT NULL,
	"customer_code" integer NOT NULL,
	"created_by_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_preview_link_hash_chk" CHECK ("order_preview_link"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "order_preview_link_expiry_chk" CHECK ("order_preview_link"."expires_at" > "order_preview_link"."created_at")
);
--> statement-breakpoint
ALTER TABLE "order_preview_link" ADD CONSTRAINT "order_preview_link_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_preview_link" ADD CONSTRAINT "order_preview_link_created_by_account_id_account_id_fk" FOREIGN KEY ("created_by_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_preview_link_token_hash_uq" ON "order_preview_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "order_preview_link_order_idx" ON "order_preview_link" USING btree ("order_id");
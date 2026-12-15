CREATE TABLE "order_preview_link" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" text NOT NULL,
	"customer_code" integer NOT NULL,
	"created_by_account_id" uuid NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"document" jsonb NOT NULL,
	CONSTRAINT "order_preview_link_hash_chk" CHECK ("order_preview_link"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "order_preview_link_expiry_chk" CHECK ("order_preview_link"."expires_at" > "order_preview_link"."created_at")
);
--> statement-breakpoint
ALTER TABLE "order_preview_link" ADD CONSTRAINT "order_preview_link_created_by_account_id_account_id_fk" FOREIGN KEY ("created_by_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_preview_link_token_hash_uq" ON "order_preview_link" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "order_preview_link_expires_idx" ON "order_preview_link" USING btree ("expires_at");
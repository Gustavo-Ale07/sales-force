CREATE TABLE "order_email_request" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"customer_code" integer NOT NULL,
	"recipient" text,
	"requested_by_account_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"last_error_class" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_email_request_status_chk" CHECK ("order_email_request"."status" in ('pending', 'sending', 'sent', 'failed')),
	CONSTRAINT "order_email_request_recipient_chk" CHECK (("order_email_request"."status" in ('pending', 'sending')) = ("order_email_request"."recipient" is not null))
);
--> statement-breakpoint
ALTER TABLE "order_email_request" ADD CONSTRAINT "order_email_request_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_email_request" ADD CONSTRAINT "order_email_request_requested_by_account_id_account_id_fk" FOREIGN KEY ("requested_by_account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_email_request_open_idx" ON "order_email_request" USING btree ("created_at") WHERE "order_email_request"."status" in ('pending', 'sending');--> statement-breakpoint
CREATE INDEX "order_email_request_order_idx" ON "order_email_request" USING btree ("order_id");
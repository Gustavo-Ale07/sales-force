CREATE TABLE "outbound_email" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"order_id" uuid NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone NOT NULL,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"last_error_class" text,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "outbound_email_kind_chk" CHECK ("outbound_email"."kind" in ('order_received', 'order_confirmed', 'order_invoiced')),
	CONSTRAINT "outbound_email_status_chk" CHECK ("outbound_email"."status" in ('pending', 'sending', 'sent', 'skipped_no_recipient', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "outbound_email" ADD CONSTRAINT "outbound_email_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outbound_email_dedupe_key_uq" ON "outbound_email" USING btree ("dedupe_key");--> statement-breakpoint
CREATE INDEX "outbound_email_due_idx" ON "outbound_email" USING btree ("next_attempt_at") WHERE "outbound_email"."status" in ('pending', 'sending');--> statement-breakpoint
CREATE INDEX "outbound_email_order_id_idx" ON "outbound_email" USING btree ("order_id");
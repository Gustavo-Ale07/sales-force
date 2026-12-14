CREATE TABLE "order_stage_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"order_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"occurred_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_stage_event_stage_chk" CHECK ("order_stage_event"."stage" in ('sent_to_force', 'received', 'in_review', 'financial_check', 'in_dispatch', 'in_invoicing', 'invoiced', 'quotation', 'barred'))
);
--> statement-breakpoint
CREATE TABLE "order_tracking" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	CONSTRAINT "order_tracking_code_chk" CHECK ("order_tracking"."code" ~ '^PLC-[2-9A-HJKMNP-Z]{6}$')
);
--> statement-breakpoint
ALTER TABLE "order_stage_event" ADD CONSTRAINT "order_stage_event_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_tracking" ADD CONSTRAINT "order_tracking_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "order_stage_event_order_stage_uq" ON "order_stage_event" USING btree ("order_id","stage");--> statement-breakpoint
CREATE UNIQUE INDEX "order_tracking_code_uq" ON "order_tracking" USING btree ("code");
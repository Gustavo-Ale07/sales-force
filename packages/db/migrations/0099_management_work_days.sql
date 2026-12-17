CREATE TABLE "work_day_off" (
	"day" date PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "work_day_off_kind_chk" CHECK ("work_day_off"."kind" in ('holiday', 'vacation', 'half'))
);
--> statement-breakpoint
ALTER TABLE "erp_panel_document" ADD COLUMN "order_date" date;--> statement-breakpoint
ALTER TABLE "work_day_off" ADD CONSTRAINT "work_day_off_updated_by_account_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;
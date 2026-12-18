CREATE TABLE "owner_digest_address" (
	"address" text PRIMARY KEY NOT NULL,
	"account_id" uuid,
	"sent_on" date,
	"created_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL
);
--> statement-breakpoint
ALTER TABLE "work_day_off" DROP CONSTRAINT "work_day_off_kind_chk";--> statement-breakpoint
ALTER TABLE "owner_digest_address" ADD CONSTRAINT "owner_digest_address_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_digest_address" ADD CONSTRAINT "owner_digest_address_created_by_account_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_day_off" ADD CONSTRAINT "work_day_off_kind_chk" CHECK ("work_day_off"."kind" in ('holiday', 'vacation', 'half', 'worked'));
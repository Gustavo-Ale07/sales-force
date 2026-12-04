ALTER TABLE "notification" ADD COLUMN "push_ticket_id" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "push_receipt_state" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "push_receipt_checked_at" timestamp with time zone;
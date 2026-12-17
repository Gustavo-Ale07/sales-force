CREATE TABLE "erp_owner_excluded_item" (
	"nunota" integer NOT NULL,
	"product_code" integer NOT NULL,
	"invoice_day" date NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"amount" numeric(14, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_owner_excluded_item_pk" PRIMARY KEY("nunota","product_code")
);
--> statement-breakpoint
ALTER TABLE "owner_view_access" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "owner_view_access" ADD COLUMN "email_sent_on" date;
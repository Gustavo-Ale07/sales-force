CREATE TABLE "erp_panel_commission_note" (
	"nunota" integer NOT NULL,
	"rate_percent" numeric(7, 2) NOT NULL,
	"promo" boolean NOT NULL,
	"number" integer NOT NULL,
	"seller_code" integer NOT NULL,
	"customer_code" integer NOT NULL,
	"date" date NOT NULL,
	"month" date NOT NULL,
	"discount_from" numeric(7, 2) NOT NULL,
	"discount_to" numeric(7, 2) NOT NULL,
	"base" numeric(16, 2) NOT NULL,
	"discount_weight" numeric(22, 4) NOT NULL,
	"commission" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_commission_note_pk" PRIMARY KEY("nunota","rate_percent","promo"),
	CONSTRAINT "erp_panel_commission_note_chk" CHECK (extract(day from "erp_panel_commission_note"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_document" (
	"kind" text NOT NULL,
	"nunota" integer NOT NULL,
	"number" integer NOT NULL,
	"seller_code" integer NOT NULL,
	"customer_code" integer NOT NULL,
	"date" date NOT NULL,
	"month" date NOT NULL,
	"week_start" date NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"order_nunota" integer,
	"from_earlier" boolean NOT NULL,
	"billed_month" date,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_document_pk" PRIMARY KEY("kind","nunota"),
	CONSTRAINT "erp_panel_document_chk" CHECK ("erp_panel_document"."kind" in ('invoice', 'order') and extract(day from "erp_panel_document"."month") = 1)
);
--> statement-breakpoint
CREATE INDEX "erp_panel_commission_note_month_idx" ON "erp_panel_commission_note" USING btree ("month");--> statement-breakpoint
CREATE INDEX "erp_panel_document_month_idx" ON "erp_panel_document" USING btree ("kind","month");
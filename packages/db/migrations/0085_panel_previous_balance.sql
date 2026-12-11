CREATE TABLE "erp_panel_balance" (
	"month" date PRIMARY KEY NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_balance_chk" CHECK (extract(day from "erp_panel_balance"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_balance_order" (
	"month" date NOT NULL,
	"nunota" integer NOT NULL,
	"seller_code" integer NOT NULL,
	"customer_code" integer NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	CONSTRAINT "erp_panel_balance_order_pk" PRIMARY KEY("month","nunota")
);
--> statement-breakpoint
ALTER TABLE "erp_panel_document" DROP CONSTRAINT "erp_panel_document_pk";--> statement-breakpoint
ALTER TABLE "erp_panel_document" ADD CONSTRAINT "erp_panel_document_uq" UNIQUE NULLS NOT DISTINCT("kind","nunota","billed_month");
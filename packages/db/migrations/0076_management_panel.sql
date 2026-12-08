CREATE TABLE "erp_panel_invoiced_week" (
	"seller_code" integer NOT NULL,
	"month" date NOT NULL,
	"week_start" date NOT NULL,
	"invoiced" numeric(16, 2) NOT NULL,
	"invoiced_from_earlier" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_invoiced_week_pk" PRIMARY KEY("seller_code","month","week_start"),
	CONSTRAINT "erp_panel_invoiced_week_chk" CHECK ("erp_panel_invoiced_week"."invoiced" >= 0 and "erp_panel_invoiced_week"."invoiced_from_earlier" >= 0 and extract(day from "erp_panel_invoiced_week"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_order_balance" (
	"seller_code" integer NOT NULL,
	"order_month" date NOT NULL,
	"billed_month" date,
	"amount" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_order_balance_uq" UNIQUE NULLS NOT DISTINCT("seller_code","order_month","billed_month"),
	CONSTRAINT "erp_panel_order_balance_chk" CHECK ("erp_panel_order_balance"."amount" >= 0 and extract(day from "erp_panel_order_balance"."order_month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_product_month" (
	"seller_code" integer NOT NULL,
	"month" date NOT NULL,
	"product_code" integer NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_product_month_pk" PRIMARY KEY("seller_code","month","product_code"),
	CONSTRAINT "erp_panel_product_month_chk" CHECK ("erp_panel_product_month"."amount" >= 0 and extract(day from "erp_panel_product_month"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_seller" (
	"seller_code" integer PRIMARY KEY NOT NULL,
	"nickname" text NOT NULL,
	"user_name" text,
	"supervisor_code" integer,
	"supervisor_name" text,
	"region_name" text,
	"group_code" integer,
	"group_name" text,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "erp_panel_invoiced_week_month_idx" ON "erp_panel_invoiced_week" USING btree ("month");
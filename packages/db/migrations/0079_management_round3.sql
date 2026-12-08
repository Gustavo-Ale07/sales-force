CREATE TABLE "erp_commission_band" (
	"rule_code" integer NOT NULL,
	"id" integer NOT NULL,
	"rate" numeric(14, 4) NOT NULL,
	"rate_type" text NOT NULL,
	"basis" text NOT NULL,
	"ceiling" numeric(16, 4) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_commission_band_pk" PRIMARY KEY("rule_code","id")
);
--> statement-breakpoint
CREATE TABLE "erp_commission_check" (
	"id" integer PRIMARY KEY NOT NULL,
	"ok" boolean NOT NULL,
	"checked" integer NOT NULL,
	"mismatched" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp_commission_rule" (
	"code" integer PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp_commission_rule_group" (
	"rule_code" integer NOT NULL,
	"group_code" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_commission_rule_group_pk" PRIMARY KEY("rule_code","group_code")
);
--> statement-breakpoint
CREATE TABLE "erp_commission_rule_seller" (
	"rule_code" integer NOT NULL,
	"seller_code" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_commission_rule_seller_pk" PRIMARY KEY("rule_code","seller_code")
);
--> statement-breakpoint
CREATE TABLE "erp_panel_commission_line" (
	"source" text NOT NULL,
	"nunota" integer NOT NULL,
	"number" integer NOT NULL,
	"seller_code" integer NOT NULL,
	"customer_code" integer NOT NULL,
	"date" date NOT NULL,
	"month" date NOT NULL,
	"promo" boolean NOT NULL,
	"product_group" integer NOT NULL,
	"discount_percent" numeric(16, 8) NOT NULL,
	"items" integer NOT NULL,
	"base" numeric(16, 2) NOT NULL,
	"commission" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_commission_line_pk" PRIMARY KEY("source","nunota","product_group","discount_percent","promo"),
	CONSTRAINT "erp_panel_commission_line_chk" CHECK ("erp_panel_commission_line"."source" in ('invoice', 'open') and extract(day from "erp_panel_commission_line"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_item_sale" (
	"month" date NOT NULL,
	"seller_code" integer NOT NULL,
	"customer_code" integer NOT NULL,
	"product_code" integer NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_item_sale_pk" PRIMARY KEY("month","seller_code","customer_code","product_code"),
	CONSTRAINT "erp_panel_item_sale_chk" CHECK ("erp_panel_item_sale"."amount" >= 0 and extract(day from "erp_panel_item_sale"."month") = 1)
);
--> statement-breakpoint
CREATE INDEX "erp_panel_commission_line_month_idx" ON "erp_panel_commission_line" USING btree ("source","month");
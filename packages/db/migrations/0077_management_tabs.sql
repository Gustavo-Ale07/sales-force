CREATE TABLE "erp_panel_commission" (
	"seller_code" integer NOT NULL,
	"month" date NOT NULL,
	"rate_percent" numeric(7, 2) NOT NULL,
	"promo" boolean NOT NULL,
	"discount_from" numeric(7, 2) NOT NULL,
	"discount_to" numeric(7, 2) NOT NULL,
	"base" numeric(16, 2) NOT NULL,
	"discount_weight" numeric(22, 4) NOT NULL,
	"commission" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_commission_pk" PRIMARY KEY("seller_code","month","rate_percent","promo"),
	CONSTRAINT "erp_panel_commission_chk" CHECK (extract(day from "erp_panel_commission"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_commission_billing" (
	"seller_code" integer NOT NULL,
	"month" date NOT NULL,
	"commission" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_commission_billing_pk" PRIMARY KEY("seller_code","month"),
	CONSTRAINT "erp_panel_commission_billing_chk" CHECK (extract(day from "erp_panel_commission_billing"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_customer_product_month" (
	"month" date NOT NULL,
	"customer_code" integer NOT NULL,
	"product_code" integer NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_customer_product_month_pk" PRIMARY KEY("month","customer_code","product_code"),
	CONSTRAINT "erp_panel_customer_product_month_chk" CHECK ("erp_panel_customer_product_month"."amount" >= 0 and extract(day from "erp_panel_customer_product_month"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "erp_panel_purchase_month" (
	"customer_code" integer NOT NULL,
	"month" date NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"documents" integer NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_panel_purchase_month_pk" PRIMARY KEY("customer_code","month"),
	CONSTRAINT "erp_panel_purchase_month_chk" CHECK ("erp_panel_purchase_month"."amount" >= 0 and "erp_panel_purchase_month"."documents" >= 0 and extract(day from "erp_panel_purchase_month"."month") = 1)
);
--> statement-breakpoint
CREATE INDEX "erp_panel_purchase_month_month_idx" ON "erp_panel_purchase_month" USING btree ("month");
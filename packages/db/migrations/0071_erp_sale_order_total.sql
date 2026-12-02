CREATE TABLE "erp_sale_order_total" (
	"seller_code" integer NOT NULL,
	"month" date NOT NULL,
	"order_count" integer NOT NULL,
	"total_amount" numeric(14, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_sale_order_total_pk" PRIMARY KEY("seller_code","month"),
	CONSTRAINT "erp_sale_order_total_values_chk" CHECK ("erp_sale_order_total"."order_count" >= 0 and "erp_sale_order_total"."total_amount" >= 0 and extract(day from "erp_sale_order_total"."month") = 1)
);
--> statement-breakpoint
CREATE INDEX "erp_sale_order_total_month_idx" ON "erp_sale_order_total" USING btree ("month");
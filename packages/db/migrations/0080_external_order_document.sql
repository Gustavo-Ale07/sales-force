ALTER TABLE "sales_order" ADD COLUMN "erp_freight_amount" numeric(14, 2);--> statement-breakpoint
ALTER TABLE "sales_order" ADD COLUMN "erp_carrier_name" text;--> statement-breakpoint
ALTER TABLE "sales_order_item" ADD COLUMN "erp_ipi_amount" numeric(14, 2);
CREATE TABLE "erp_owner_order_line" (
	"nunota" integer NOT NULL,
	"sequence" integer NOT NULL,
	"product_code" integer NOT NULL,
	"invoice_day" date NOT NULL,
	"ordered_quantity" numeric(18, 4) NOT NULL,
	"delivered_quantity" numeric(18, 4) NOT NULL,
	"unit_net" numeric(18, 6) NOT NULL,
	"closed" boolean DEFAULT false NOT NULL,
	"synced_at" timestamp with time zone NOT NULL,
	CONSTRAINT "erp_owner_order_line_pk" PRIMARY KEY("nunota","sequence")
);
--> statement-breakpoint
CREATE TABLE "erp_owner_sold_product" (
	"product_code" integer PRIMARY KEY NOT NULL,
	"quantity" numeric(18, 4) NOT NULL,
	"amount" numeric(16, 2) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "erp_owner_stock" (
	"product_code" integer PRIMARY KEY NOT NULL,
	"on_hand" numeric(18, 4) NOT NULL,
	"reserved" numeric(18, 4) NOT NULL,
	"synced_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "owner_view_access" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"granted_at" timestamp with time zone NOT NULL,
	"granted_by" uuid NOT NULL,
	"digest_enabled" boolean DEFAULT true NOT NULL,
	"digest_sent_on" date
);
--> statement-breakpoint
CREATE TABLE "sales_order_sent_item" (
	"order_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_code" integer NOT NULL,
	"quantity" numeric(14, 4) NOT NULL,
	"net_unit_price" numeric(18, 6) NOT NULL,
	"sent_at" timestamp with time zone NOT NULL,
	CONSTRAINT "sales_order_sent_item_pk" PRIMARY KEY("order_id","line_no")
);
--> statement-breakpoint
ALTER TABLE "owner_view_access" ADD CONSTRAINT "owner_view_access_account_id_account_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "owner_view_access" ADD CONSTRAINT "owner_view_access_granted_by_account_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sales_order_sent_item" ADD CONSTRAINT "sales_order_sent_item_order_id_sales_order_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."sales_order"("id") ON DELETE cascade ON UPDATE no action;
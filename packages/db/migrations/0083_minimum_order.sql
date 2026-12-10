CREATE TABLE "minimum_order_rule" (
	"id" uuid PRIMARY KEY NOT NULL,
	"seller_code" integer NOT NULL,
	"minimum_value" numeric(14, 2) NOT NULL,
	"action" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "minimum_order_rule_seller_chk" CHECK ("minimum_order_rule"."seller_code" >= 0),
	CONSTRAINT "minimum_order_rule_value_chk" CHECK ("minimum_order_rule"."minimum_value" > 0),
	CONSTRAINT "minimum_order_rule_action_chk" CHECK ("minimum_order_rule"."action" in ('block', 'warn'))
);
--> statement-breakpoint
ALTER TABLE "force_config" ADD COLUMN "negotiation_minimum_action" text DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE "minimum_order_rule" ADD CONSTRAINT "minimum_order_rule_updated_by_account_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."account"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "minimum_order_rule_seller_uidx" ON "minimum_order_rule" USING btree ("seller_code");--> statement-breakpoint
ALTER TABLE "force_config" ADD CONSTRAINT "force_config_negotiation_action_chk" CHECK ("force_config"."negotiation_minimum_action" in ('block', 'warn'));
ALTER TABLE "minimum_order_rule" ALTER COLUMN "seller_code" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "minimum_order_rule" ADD COLUMN "scope" text DEFAULT 'seller' NOT NULL;--> statement-breakpoint
ALTER TABLE "minimum_order_rule" ADD COLUMN "state" text;--> statement-breakpoint
ALTER TABLE "minimum_order_rule" ADD COLUMN "city" text;--> statement-breakpoint
CREATE UNIQUE INDEX "minimum_order_rule_state_uidx" ON "minimum_order_rule" USING btree ("state") WHERE "minimum_order_rule"."scope" = 'state';--> statement-breakpoint
CREATE UNIQUE INDEX "minimum_order_rule_city_uidx" ON "minimum_order_rule" USING btree ("state","city") WHERE "minimum_order_rule"."scope" = 'city';--> statement-breakpoint
ALTER TABLE "minimum_order_rule" ADD CONSTRAINT "minimum_order_rule_scope_chk" CHECK (("minimum_order_rule"."scope" = 'seller' and "minimum_order_rule"."seller_code" is not null and "minimum_order_rule"."state" is null and "minimum_order_rule"."city" is null)
        or ("minimum_order_rule"."scope" = 'state' and "minimum_order_rule"."seller_code" is null and "minimum_order_rule"."state" is not null and "minimum_order_rule"."city" is null)
        or ("minimum_order_rule"."scope" = 'city' and "minimum_order_rule"."seller_code" is null and "minimum_order_rule"."state" is not null and "minimum_order_rule"."city" is not null));
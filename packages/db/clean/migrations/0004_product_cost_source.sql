ALTER TABLE "c_template"."products" ADD COLUMN "cost_source" text;--> statement-breakpoint
ALTER TABLE "c_template"."products" ADD CONSTRAINT "products_cost_source" CHECK ("cost_source" in ('shopify', 'sheet'));--> statement-breakpoint
UPDATE "c_template"."products" SET "cost_source" = 'shopify' WHERE "cost_paise" IS NOT NULL;
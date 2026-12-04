ALTER TABLE "c_template"."ad_daily" ADD COLUMN "reach" bigint;--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD CONSTRAINT "ad_daily_reach" CHECK ("reach" >= 0);
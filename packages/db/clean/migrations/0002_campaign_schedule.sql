ALTER TABLE "c_template"."campaigns" ADD COLUMN "audience" text;--> statement-breakpoint
ALTER TABLE "c_template"."campaigns" ADD COLUMN "scheduled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "c_template"."social_posts" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "c_template"."social_posts" ADD COLUMN "campaign_ref" text;--> statement-breakpoint
CREATE INDEX "social_posts_scheduled_at" ON "c_template"."social_posts" USING btree ("scheduled_at");--> statement-breakpoint
ALTER TABLE "c_template"."campaigns" ADD CONSTRAINT "campaigns_audience_bytes" CHECK (octet_length("audience") <= 2048);--> statement-breakpoint
ALTER TABLE "c_template"."social_posts" ADD CONSTRAINT "social_posts_campaign_ref_bytes" CHECK (octet_length("campaign_ref") <= 128);--> statement-breakpoint
ALTER TABLE "c_template"."social_posts" ADD CONSTRAINT "social_posts_title_bytes" CHECK (octet_length("title") <= 2048);
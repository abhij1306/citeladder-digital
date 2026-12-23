ALTER TABLE "core"."ad_draft_items" ADD COLUMN "campaign_ref" text;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD COLUMN "ad_set_ref" text;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD COLUMN "ad_set_name" text;--> statement-breakpoint
UPDATE "core"."ad_draft_items" i SET "campaign_ref" = d."campaign_ref", "ad_set_ref" = d."ad_set_ref"
FROM "core"."ad_drafts" d WHERE d."client_id" = i."client_id" AND d."id" = i."draft_id";--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ALTER COLUMN "campaign_ref" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ALTER COLUMN "ad_set_ref" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD CONSTRAINT "ad_draft_items_campaign_ref" CHECK ("campaign_ref" ~ '^meta:\d{1,30}$');--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD CONSTRAINT "ad_draft_items_ad_set_ref" CHECK ("ad_set_ref" ~ '^meta:\d{1,30}$');--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD CONSTRAINT "ad_draft_items_ad_set_name" CHECK (char_length("ad_set_name") between 1 and 400);--> statement-breakpoint
UPDATE "core"."actions" SET "proposal" = ("proposal" - 'campaign' - 'ad_set' - 'items') || jsonb_build_object(
  'ad_sets', jsonb_build_array(jsonb_build_object(
    'campaign', "proposal" -> 'campaign', 'ad_set', "proposal" -> 'ad_set', 'name', null, 'items', "proposal" -> 'items'
  ))
) WHERE "proposal" ->> 'type' = 'launch_ads' AND "proposal" ? 'items';

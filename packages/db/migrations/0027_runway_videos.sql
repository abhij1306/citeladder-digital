ALTER TABLE "core"."ad_assets" DROP CONSTRAINT "ad_assets_origin_fields";--> statement-breakpoint
ALTER TABLE "core"."media_generator" DROP CONSTRAINT "media_generator_kind";--> statement-breakpoint
ALTER TABLE "core"."media_generator" DROP CONSTRAINT "media_generator_connected";--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD COLUMN "visual_request_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD COLUMN "visual_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD COLUMN "visual_error" text;--> statement-breakpoint
ALTER TABLE "core"."media_generator" ADD COLUMN "seconds" smallint;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_origin_fields" CHECK (("origin" = 'upload' and "generator_kind" is null and "prompt" is null and "cost_paise" = 0) or ("origin" = 'generated' and "generator_kind" in ('mcp', 'api', 'runway') and "model" is not null and "prompt" is not null and "cost_paise" >= 0));--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_visual_request" CHECK (("visual_request_id" is null) = ("visual_requested_at" is null));--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_visual_error" CHECK ("visual_error" is null or "visual_request_id" is null);--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_visual_error_bytes" CHECK (octet_length("visual_error") <= 2048);--> statement-breakpoint
ALTER TABLE "core"."media_generator" ADD CONSTRAINT "media_generator_kind" CHECK ("kind" in ('none', 'mcp', 'api', 'runway'));--> statement-breakpoint
ALTER TABLE "core"."media_generator" ADD CONSTRAINT "media_generator_connected" CHECK ("kind" = 'none' or ("endpoint" is not null and "model" is not null and "secret_ref" is not null and ("kind" <> 'mcp' or "tool" is not null) and ("kind" = 'runway') = ("seconds" is not null)));
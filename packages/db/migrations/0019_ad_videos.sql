ALTER TABLE "core"."ad_assets" ADD COLUMN "file_name" text;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD COLUMN "cover_ref" text;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD COLUMN "platform_video_id" text;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_file_name_length" CHECK (char_length("file_name") between 1 and 255);--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_cover_ref" CHECK ("cover_ref" ~ '^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpg|webp|gif|mp4|webm)$');--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_video_fields" CHECK ("kind" = 'video' or ("cover_ref" is null and "platform_video_id" is null));--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_platform_video_id" CHECK (octet_length("platform_video_id") <= 128);
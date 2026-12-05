CREATE TABLE "core"."ad_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"draft_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_ref" text NOT NULL,
	"origin" text NOT NULL,
	"generator_kind" text,
	"model" text,
	"prompt" text,
	"cost_paise" bigint DEFAULT 0 NOT NULL,
	"created_by" uuid NOT NULL,
	"accepted_by" uuid,
	"accepted_at" timestamp with time zone,
	"discarded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_assets_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "ad_assets_storage_ref" UNIQUE("storage_ref"),
	CONSTRAINT "ad_assets_kind" CHECK ("kind" in ('image', 'video')),
	CONSTRAINT "ad_assets_origin" CHECK ("origin" in ('upload', 'generated')),
	CONSTRAINT "ad_assets_storage_ref_key" CHECK ("storage_ref" ~ '^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpg|webp|gif|mp4|webm)$'),
	CONSTRAINT "ad_assets_origin_fields" CHECK (("origin" = 'upload' and "generator_kind" is null and "prompt" is null and "cost_paise" = 0) or ("origin" = 'generated' and "generator_kind" in ('mcp', 'api') and "model" is not null and "prompt" is not null and "cost_paise" >= 0)),
	CONSTRAINT "ad_assets_accepted" CHECK (("accepted_by" is null) = ("accepted_at" is null)),
	CONSTRAINT "ad_assets_accepted_or_discarded" CHECK ("accepted_at" is null or "discarded_at" is null),
	CONSTRAINT "ad_assets_prompt_length" CHECK (char_length("prompt") <= 1000),
	CONSTRAINT "ad_assets_model_length" CHECK (char_length("model") <= 200)
);
--> statement-breakpoint
CREATE TABLE "core"."ad_draft_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"draft_id" uuid NOT NULL,
	"client_id" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"primary_text" text NOT NULL,
	"headline" text NOT NULL,
	"description" text NOT NULL,
	"url" text NOT NULL,
	"utm" text NOT NULL,
	"score" smallint,
	"score_basis" jsonb NOT NULL,
	"critique" text,
	"ad_status" text DEFAULT 'paused' NOT NULL,
	"platform_ad_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_draft_items_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "ad_draft_items_ad_status" CHECK ("ad_status" in ('paused', 'active')),
	CONSTRAINT "ad_draft_items_score" CHECK ("score" is null or "score" between 0 and 100),
	CONSTRAINT "ad_draft_items_score_basis" CHECK (("score" is null) = (("score_basis" ->> 'kind') = 'not_enough_history')),
	CONSTRAINT "ad_draft_items_copy_length" CHECK (char_length("primary_text") between 1 and 500 and char_length("headline") between 1 and 60 and char_length("description") between 1 and 120),
	CONSTRAINT "ad_draft_items_url" CHECK ("url" ~ '^https?://' and octet_length("url") <= 2048),
	CONSTRAINT "ad_draft_items_utm_bytes" CHECK (octet_length("utm") <= 2048),
	CONSTRAINT "ad_draft_items_critique_bytes" CHECK (octet_length("critique") <= 2048),
	CONSTRAINT "ad_draft_items_platform_ad_id" CHECK (octet_length("platform_ad_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "core"."ad_drafts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"brief_action_id" uuid,
	"brief" jsonb NOT NULL,
	"campaign_ref" text NOT NULL,
	"ad_set_ref" text NOT NULL,
	"placement" text DEFAULT 'automatic' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"copy_state" text DEFAULT 'none' NOT NULL,
	"copy_variants" jsonb,
	"copy_error" text,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ad_drafts_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "ad_drafts_status" CHECK ("status" in ('draft', 'in_review', 'launched', 'declined')),
	CONSTRAINT "ad_drafts_placement" CHECK ("placement" in ('automatic', 'feeds', 'stories_reels')),
	CONSTRAINT "ad_drafts_copy_state" CHECK ("copy_state" in ('none', 'writing', 'ready', 'failed')),
	CONSTRAINT "ad_drafts_campaign_ref" CHECK ("campaign_ref" ~ '^meta:\d{1,30}$'),
	CONSTRAINT "ad_drafts_ad_set_ref" CHECK ("ad_set_ref" ~ '^meta:\d{1,30}$'),
	CONSTRAINT "ad_drafts_brief_object" CHECK (jsonb_typeof("brief") = 'object'),
	CONSTRAINT "ad_drafts_copy_ready" CHECK ("copy_state" <> 'ready' or "copy_variants" is not null),
	CONSTRAINT "ad_drafts_copy_error" CHECK (("copy_state" = 'failed') = ("copy_error" is not null)),
	CONSTRAINT "ad_drafts_copy_error_bytes" CHECK (octet_length("copy_error") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "core"."media_generator" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"kind" text DEFAULT 'none' NOT NULL,
	"endpoint" text,
	"tool" text,
	"model" text,
	"secret_ref" text,
	"monthly_count_cap" integer DEFAULT 0 NOT NULL,
	"monthly_paise_cap" bigint DEFAULT 0 NOT NULL,
	"cost_per_generation_paise" bigint DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "media_generator_single" CHECK ("id" = 1),
	CONSTRAINT "media_generator_kind" CHECK ("kind" in ('none', 'mcp', 'api')),
	CONSTRAINT "media_generator_connected" CHECK ("kind" = 'none' or ("endpoint" is not null and "model" is not null and "secret_ref" is not null and ("kind" <> 'mcp' or "tool" is not null))),
	CONSTRAINT "media_generator_caps" CHECK ("monthly_count_cap" >= 0 and "monthly_paise_cap" >= 0 and "cost_per_generation_paise" >= 0)
);
--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_accepted_by_users_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_assets" ADD CONSTRAINT "ad_assets_draft_fk" FOREIGN KEY ("client_id","draft_id") REFERENCES "core"."ad_drafts"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD CONSTRAINT "ad_draft_items_draft_fk" FOREIGN KEY ("client_id","draft_id") REFERENCES "core"."ad_drafts"("client_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_draft_items" ADD CONSTRAINT "ad_draft_items_asset_fk" FOREIGN KEY ("client_id","asset_id") REFERENCES "core"."ad_assets"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."ad_drafts" ADD CONSTRAINT "ad_drafts_brief_action_fk" FOREIGN KEY ("client_id","brief_action_id") REFERENCES "core"."actions"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_assets_client_generated" ON "core"."ad_assets" USING btree ("client_id","created_at") WHERE "origin" = 'generated';--> statement-breakpoint
CREATE INDEX "ad_assets_draft" ON "core"."ad_assets" USING btree ("draft_id","created_at");--> statement-breakpoint
CREATE INDEX "ad_draft_items_draft" ON "core"."ad_draft_items" USING btree ("draft_id","created_at");--> statement-breakpoint
CREATE INDEX "ad_drafts_client_updated" ON "core"."ad_drafts" USING btree ("client_id","updated_at" DESC NULLS LAST);
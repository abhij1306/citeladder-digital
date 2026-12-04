CREATE TABLE "core"."competitor_ad_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"competitor_ad_id" uuid NOT NULL,
	"checked_at" timestamp with time zone NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"checked_by" text,
	CONSTRAINT "competitor_ad_checks_status" CHECK ("status" in ('running', 'stopped', 'unknown')),
	CONSTRAINT "competitor_ad_checks_source" CHECK ("source" in ('manual', 'meta_api', 'provider')),
	CONSTRAINT "competitor_ad_checks_checker" CHECK (("source" = 'manual') = ("checked_by" is not null))
);
--> statement-breakpoint
CREATE TABLE "core"."competitor_ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"competitor_id" uuid NOT NULL,
	"source" text NOT NULL,
	"external_ref" text,
	"platform" text NOT NULL,
	"format" text,
	"first_seen" date NOT NULL,
	"start_date" date,
	"last_seen_active" date,
	"status" text DEFAULT 'unknown' NOT NULL,
	"copy_text" text,
	"asset_ref" text,
	"landing_url" text,
	"tags" jsonb NOT NULL,
	"captured_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitor_ads_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "competitor_ads_source" CHECK ("source" in ('manual', 'meta_api', 'provider')),
	CONSTRAINT "competitor_ads_platform" CHECK ("platform" in ('facebook', 'instagram', 'audience_network', 'messenger', 'whatsapp', 'threads', 'google', 'youtube', 'other')),
	CONSTRAINT "competitor_ads_format" CHECK ("format" in ('image', 'video', 'carousel', 'text')),
	CONSTRAINT "competitor_ads_status" CHECK ("status" in ('running', 'stopped', 'unknown')),
	CONSTRAINT "competitor_ads_external_ref_bytes" CHECK (octet_length("external_ref") <= 2048),
	CONSTRAINT "competitor_ads_ref_when_pulled" CHECK ("source" = 'manual' or "external_ref" is not null),
	CONSTRAINT "competitor_ads_start_when_manual" CHECK ("source" <> 'manual' or "start_date" is not null),
	CONSTRAINT "competitor_ads_dates" CHECK ("start_date" is null or "last_seen_active" is null or "start_date" <= "last_seen_active"),
	CONSTRAINT "competitor_ads_copy_bytes" CHECK (octet_length("copy_text") <= 8192),
	CONSTRAINT "competitor_ads_asset_ref" CHECK ("asset_ref" ~ '^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpg|webp|gif|mp4|webm)$'),
	CONSTRAINT "competitor_ads_landing_url_bytes" CHECK (octet_length("landing_url") <= 2048),
	CONSTRAINT "competitor_ads_tags_object" CHECK (jsonb_typeof("tags") = 'object')
);
--> statement-breakpoint
CREATE TABLE "core"."competitors" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"fb_page_id" text,
	"ig_handle" text,
	"website" text,
	"source" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competitors_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "competitors_client_name" UNIQUE("client_id","name"),
	CONSTRAINT "competitors_source" CHECK ("source" in ('citeladder', 'manual')),
	CONSTRAINT "competitors_name_length" CHECK (char_length("name") between 1 and 120),
	CONSTRAINT "competitors_fb_page_id" CHECK ("fb_page_id" ~ '^\d{1,30}$'),
	CONSTRAINT "competitors_ig_handle" CHECK ("ig_handle" ~ '^[a-z0-9._]{1,30}$'),
	CONSTRAINT "competitors_website_bytes" CHECK (octet_length("website") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "core"."competitor_ad_checks" ADD CONSTRAINT "competitor_ad_checks_ad_fk" FOREIGN KEY ("client_id","competitor_ad_id") REFERENCES "core"."competitor_ads"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competitor_ads" ADD CONSTRAINT "competitor_ads_competitor_fk" FOREIGN KEY ("client_id","competitor_id") REFERENCES "core"."competitors"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."competitors" ADD CONSTRAINT "competitors_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competitor_ad_checks_ad_checked" ON "core"."competitor_ad_checks" USING btree ("competitor_ad_id","checked_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "competitor_ads_source_ref" ON "core"."competitor_ads" USING btree ("client_id","source","external_ref") WHERE "external_ref" is not null;--> statement-breakpoint
CREATE INDEX "competitor_ads_client_competitor" ON "core"."competitor_ads" USING btree ("client_id","competitor_id","start_date" DESC NULLS LAST);
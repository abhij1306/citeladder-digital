CREATE TABLE "c_template"."creative_ads" (
	"platform" text NOT NULL,
	"ad_id" text NOT NULL,
	"creative_id" text NOT NULL,
	"changed_on" date,
	CONSTRAINT "creative_ads_pk" PRIMARY KEY("platform","ad_id"),
	CONSTRAINT "creative_ads_ad_id_bytes" CHECK (octet_length("ad_id") <= 128)
);
--> statement-breakpoint
ALTER TABLE "c_template"."creatives" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "c_template"."creatives" ADD COLUMN "body" text;--> statement-breakpoint
ALTER TABLE "c_template"."creative_ads" ADD CONSTRAINT "creative_ads_creative_fk" FOREIGN KEY ("platform","creative_id") REFERENCES "c_template"."creatives"("platform","creative_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_template"."creatives" ADD CONSTRAINT "creatives_title_bytes" CHECK (octet_length("title") <= 2048);--> statement-breakpoint
ALTER TABLE "c_template"."creatives" ADD CONSTRAINT "creatives_body_bytes" CHECK (octet_length("body") <= 2048);
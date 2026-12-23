CREATE TABLE "core"."creator_ad_assets" (
	"client_id" text NOT NULL,
	"asset_id" uuid NOT NULL,
	"deliverable_id" uuid NOT NULL,
	CONSTRAINT "creator_ad_assets_pk" PRIMARY KEY("client_id","asset_id")
);
--> statement-breakpoint
CREATE TABLE "core"."creator_scripts" (
	"client_id" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"request_id" uuid NOT NULL,
	"state" text NOT NULL,
	"script" jsonb,
	"basis" jsonb,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creator_scripts_pk" PRIMARY KEY("client_id","campaign_id"),
	CONSTRAINT "creator_scripts_state" CHECK ("state" in ('writing', 'ready', 'failed')),
	CONSTRAINT "creator_scripts_ready" CHECK ("state" <> 'ready' or ("script" is not null and "basis" is not null)),
	CONSTRAINT "creator_scripts_failed" CHECK (("state" = 'failed') = ("error" is not null)),
	CONSTRAINT "creator_scripts_error_bytes" CHECK (octet_length("error") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "core"."creator_ad_assets" ADD CONSTRAINT "creator_ad_assets_asset_fk" FOREIGN KEY ("client_id","asset_id") REFERENCES "core"."ad_assets"("client_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_ad_assets" ADD CONSTRAINT "creator_ad_assets_deliverable_fk" FOREIGN KEY ("client_id","deliverable_id") REFERENCES "core"."creator_deliverables"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_scripts" ADD CONSTRAINT "creator_scripts_campaign_fk" FOREIGN KEY ("client_id","campaign_id") REFERENCES "core"."creator_campaigns"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "creator_ad_assets_deliverable" ON "core"."creator_ad_assets" USING btree ("client_id","deliverable_id");
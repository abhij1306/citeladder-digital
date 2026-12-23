CREATE TABLE "c_template"."lead_attribution" (
	"record_source" text NOT NULL,
	"lead_ref" text NOT NULL,
	"method" text NOT NULL,
	"channel" text,
	"platform" text,
	"campaign_id" text,
	"origin" text NOT NULL,
	CONSTRAINT "lead_attribution_pk" PRIMARY KEY("record_source","lead_ref"),
	CONSTRAINT "lead_attribution_method" CHECK ("method" in ('campaign_id', 'utm', 'campaign_name', 'source', 'none')),
	CONSTRAINT "lead_attribution_channel" CHECK ("channel" in ('meta_ads', 'google_ads', 'whatsapp', 'email', 'social')),
	CONSTRAINT "lead_attribution_platform" CHECK ("platform" in ('meta', 'google', 'whatsapp', 'email', 'social')),
	CONSTRAINT "lead_attribution_origin" CHECK ("origin" in ('direct', 'organic', 'referral', 'ai_assistant', 'email', 'whatsapp', 'social', 'offline', 'other', 'not_recorded')),
	CONSTRAINT "lead_attribution_matched" CHECK (("method" = 'none') = ("channel" is null) and ("channel" is null) = ("platform" is null) and ("method" in ('none', 'source')) = ("campaign_id" is null))
);
--> statement-breakpoint
CREATE TABLE "c_template"."lead_imports" (
	"import_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"state" text NOT NULL,
	"rows_read" integer NOT NULL,
	"rows_rejected" integer NOT NULL,
	"leads_added" integer NOT NULL,
	"leads_changed" integer NOT NULL,
	"uploaded_by" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "lead_imports_state" CHECK ("state" in ('imported', 'rejected')),
	CONSTRAINT "lead_imports_rows" CHECK ("rows_rejected" between 0 and "rows_read" and "leads_added" >= 0 and "leads_changed" >= 0 and "leads_added" + "leads_changed" <= "rows_read"),
	CONSTRAINT "lead_imports_uploaded_by_bytes" CHECK (octet_length("uploaded_by") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."lead_stage_map" (
	"word" text PRIMARY KEY NOT NULL,
	"stage" text NOT NULL,
	CONSTRAINT "lead_stage_map_stage" CHECK ("stage" in ('new', 'contacted', 'qualified', 'opportunity', 'won', 'lost')),
	CONSTRAINT "lead_stage_map_word_length" CHECK (char_length("word") between 1 and 80),
	CONSTRAINT "lead_stage_map_word_bytes" CHECK (octet_length("word") <= 320)
);
--> statement-breakpoint
CREATE TABLE "c_template"."leads" (
	"record_source" text NOT NULL,
	"lead_ref" text NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"stage" text NOT NULL,
	"qualified" boolean NOT NULL,
	"qualified_at" timestamp with time zone,
	"won_at" timestamp with time zone,
	"value_paise" bigint,
	"contact_key" text,
	"source_label" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"referrer_domain" text,
	"campaign_id" text,
	"campaign_name" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "leads_pk" PRIMARY KEY("record_source","lead_ref"),
	CONSTRAINT "leads_record_source" CHECK ("record_source" in ('csv')),
	CONSTRAINT "leads_stage" CHECK ("stage" in ('new', 'contacted', 'qualified', 'opportunity', 'won', 'lost')),
	CONSTRAINT "leads_qualified" CHECK (case when "stage" in ('new', 'contacted') then not "qualified" when "stage" = 'lost' then true else "qualified" end),
	CONSTRAINT "leads_qualified_at" CHECK ("qualified_at" is null or "qualified"),
	CONSTRAINT "leads_won" CHECK ("stage" = 'won' or ("won_at" is null and "value_paise" is null)),
	CONSTRAINT "leads_value" CHECK ("value_paise" >= 0),
	CONSTRAINT "leads_contact_key" CHECK ("contact_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "leads_no_email_ref" CHECK (position('@' in "lead_ref") = 0),
	CONSTRAINT "leads_lead_ref_bytes" CHECK (octet_length("lead_ref") <= 128),
	CONSTRAINT "leads_source_label_bytes" CHECK (octet_length("source_label") <= 128),
	CONSTRAINT "leads_utm_source_bytes" CHECK (octet_length("utm_source") <= 128),
	CONSTRAINT "leads_utm_medium_bytes" CHECK (octet_length("utm_medium") <= 128),
	CONSTRAINT "leads_utm_campaign_bytes" CHECK (octet_length("utm_campaign") <= 128),
	CONSTRAINT "leads_referrer_domain_bytes" CHECK (octet_length("referrer_domain") <= 128),
	CONSTRAINT "leads_campaign_id_bytes" CHECK (octet_length("campaign_id") <= 128),
	CONSTRAINT "leads_campaign_name_bytes" CHECK (octet_length("campaign_name") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD COLUMN "platform_leads" double precision;--> statement-breakpoint
ALTER TABLE "c_template"."lead_attribution" ADD CONSTRAINT "lead_attribution_lead_fk" FOREIGN KEY ("record_source","lead_ref") REFERENCES "c_template"."leads"("record_source","lead_ref") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lead_imports_uploaded_at" ON "c_template"."lead_imports" USING btree ("uploaded_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "leads_created_at" ON "c_template"."leads" USING btree ("created_at");--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD CONSTRAINT "ad_daily_platform_leads" CHECK ("platform_leads" >= 0 and "platform_leads" < 'Infinity'::double precision);
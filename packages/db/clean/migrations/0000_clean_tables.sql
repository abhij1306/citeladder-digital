CREATE TABLE "c_template"."ad_daily" (
	"platform" text NOT NULL,
	"campaign_id" text NOT NULL,
	"ad_id" text NOT NULL,
	"date" date NOT NULL,
	"spend_paise" bigint NOT NULL,
	"impressions" bigint NOT NULL,
	"clicks" bigint NOT NULL,
	"platform_orders" double precision NOT NULL,
	"platform_revenue_paise" bigint NOT NULL,
	"impression_share_lost_budget" double precision,
	CONSTRAINT "ad_daily_pk" PRIMARY KEY("platform","campaign_id","ad_id","date"),
	CONSTRAINT "ad_daily_platform" CHECK ("platform" in ('meta', 'google')),
	CONSTRAINT "ad_daily_metrics" CHECK ("spend_paise" >= 0 and "impressions" >= 0 and "clicks" >= 0 and "platform_orders" >= 0 and "platform_revenue_paise" >= 0),
	CONSTRAINT "ad_daily_platform_orders_finite" CHECK ("platform_orders" < 'Infinity'::double precision),
	CONSTRAINT "ad_daily_impression_share_lost_budget_rate" CHECK ("impression_share_lost_budget" between 0 and 1),
	CONSTRAINT "ad_daily_ad_id_bytes" CHECK (octet_length("ad_id") <= 128),
	CONSTRAINT "ad_daily_campaign_id_bytes" CHECK (octet_length("campaign_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."ai_referrals_daily" (
	"source_domain" text NOT NULL,
	"date" date NOT NULL,
	"sessions" integer DEFAULT 0 NOT NULL,
	"orders" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_referrals_daily_pk" PRIMARY KEY("source_domain","date"),
	CONSTRAINT "ai_referrals_daily_source_domain_bytes" CHECK (octet_length("source_domain") <= 128),
	CONSTRAINT "ai_referrals_daily_metrics" CHECK ("sessions" >= 0 and "orders" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."campaigns" (
	"platform" text NOT NULL,
	"campaign_id" text NOT NULL,
	"name" text NOT NULL,
	"objective" text,
	"status" text NOT NULL,
	"daily_budget_paise" bigint,
	"utm_campaign" text,
	"coupon_code" text,
	CONSTRAINT "campaigns_pk" PRIMARY KEY("platform","campaign_id"),
	CONSTRAINT "campaigns_platform" CHECK ("platform" in ('meta', 'google', 'whatsapp', 'email', 'social')),
	CONSTRAINT "campaigns_campaign_id_bytes" CHECK (octet_length("campaign_id") <= 128),
	CONSTRAINT "campaigns_utm_bytes" CHECK (octet_length("utm_campaign") <= 128),
	CONSTRAINT "campaigns_coupon_bytes" CHECK (octet_length("coupon_code") <= 128),
	CONSTRAINT "campaigns_budget" CHECK ("daily_budget_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."contacts" (
	"contact_key" text PRIMARY KEY NOT NULL,
	"email_opt_in" boolean DEFAULT false NOT NULL,
	"wa_opt_in" boolean DEFAULT false NOT NULL,
	"consent_at" timestamp with time zone,
	"consent_source" text,
	"orders_count" integer DEFAULT 0 NOT NULL,
	"spent_paise" bigint DEFAULT 0 NOT NULL,
	"last_order_at" timestamp with time zone,
	"city" text,
	"segments" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "contacts_contact_key" CHECK ("contact_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "contacts_totals" CHECK ("orders_count" >= 0 and "spent_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."creative_daily" (
	"platform" text NOT NULL,
	"creative_id" text NOT NULL,
	"date" date NOT NULL,
	"spend_paise" bigint NOT NULL,
	"impressions" bigint NOT NULL,
	"clicks" bigint NOT NULL,
	"ctr" double precision,
	CONSTRAINT "creative_daily_pk" PRIMARY KEY("platform","creative_id","date"),
	CONSTRAINT "creative_daily_metrics" CHECK ("spend_paise" >= 0 and "impressions" >= 0 and "clicks" >= 0),
	CONSTRAINT "creative_daily_ctr_rate" CHECK ("ctr" between 0 and 1)
);
--> statement-breakpoint
CREATE TABLE "c_template"."creatives" (
	"platform" text NOT NULL,
	"creative_id" text NOT NULL,
	"name" text NOT NULL,
	"format" text NOT NULL,
	"channel" text NOT NULL,
	"first_seen" date,
	"asset_url" text,
	CONSTRAINT "creatives_pk" PRIMARY KEY("platform","creative_id"),
	CONSTRAINT "creatives_platform" CHECK ("platform" in ('meta', 'google', 'whatsapp', 'email', 'social')),
	CONSTRAINT "creatives_channel" CHECK ("channel" in ('meta_ads', 'google_ads', 'whatsapp', 'email', 'social')),
	CONSTRAINT "creatives_creative_id_bytes" CHECK (octet_length("creative_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."feed_issues" (
	"source" text NOT NULL,
	"item_ref" text NOT NULL,
	"issue" text NOT NULL,
	"detail" text,
	"first_seen" timestamp with time zone NOT NULL,
	"last_seen" timestamp with time zone NOT NULL,
	CONSTRAINT "feed_issues_pk" PRIMARY KEY("source","item_ref","issue"),
	CONSTRAINT "feed_issues_source_bytes" CHECK (octet_length("source") <= 128),
	CONSTRAINT "feed_issues_item_ref_bytes" CHECK (octet_length("item_ref") <= 128),
	CONSTRAINT "feed_issues_issue_bytes" CHECK (octet_length("issue") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."flow_steps_daily" (
	"flow_ref" text NOT NULL,
	"step_ref" text NOT NULL,
	"date" date NOT NULL,
	"entered" integer DEFAULT 0 NOT NULL,
	"completed" integer DEFAULT 0 NOT NULL,
	"orders" integer DEFAULT 0 NOT NULL,
	"revenue_paise" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "flow_steps_daily_pk" PRIMARY KEY("flow_ref","step_ref","date"),
	CONSTRAINT "flow_steps_daily_metrics" CHECK ("entered" >= 0 and "completed" >= 0 and "orders" >= 0 and "revenue_paise" >= 0),
	CONSTRAINT "flow_steps_daily_flow_ref_bytes" CHECK (octet_length("flow_ref") <= 128),
	CONSTRAINT "flow_steps_daily_step_ref_bytes" CHECK (octet_length("step_ref") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."messaging_daily" (
	"channel" text NOT NULL,
	"campaign_ref" text NOT NULL,
	"date" date NOT NULL,
	"sent" integer DEFAULT 0 NOT NULL,
	"delivered" integer DEFAULT 0 NOT NULL,
	"opened" integer,
	"clicked" integer DEFAULT 0 NOT NULL,
	"orders" integer DEFAULT 0 NOT NULL,
	"revenue_paise" bigint DEFAULT 0 NOT NULL,
	"cost_paise" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "messaging_daily_pk" PRIMARY KEY("channel","campaign_ref","date"),
	CONSTRAINT "messaging_daily_channel" CHECK ("channel" in ('email', 'whatsapp')),
	CONSTRAINT "messaging_daily_metrics" CHECK ("sent" >= 0 and "delivered" >= 0 and "clicked" >= 0 and "orders" >= 0 and "revenue_paise" >= 0 and "cost_paise" >= 0),
	CONSTRAINT "messaging_daily_opened" CHECK ("opened" >= 0),
	CONSTRAINT "messaging_daily_campaign_ref_bytes" CHECK (octet_length("campaign_ref") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."order_attribution" (
	"order_id" text PRIMARY KEY NOT NULL,
	"channel" text,
	"platform" text,
	"campaign_id" text,
	"method" text NOT NULL,
	"landing_source" text NOT NULL,
	CONSTRAINT "order_attribution_channel" CHECK ("channel" in ('meta_ads', 'google_ads', 'whatsapp', 'email', 'social')),
	CONSTRAINT "order_attribution_platform" CHECK ("platform" in ('meta', 'google', 'whatsapp', 'email', 'social')),
	CONSTRAINT "order_attribution_method" CHECK ("method" in ('coupon', 'utm', 'none')),
	CONSTRAINT "order_attribution_landing" CHECK ("landing_source" in ('direct', 'organic', 'referral', 'ai_assistant', 'email', 'whatsapp', 'social')),
	CONSTRAINT "order_attribution_matched" CHECK (("method" = 'none' and "campaign_id" is null and "channel" is null) or ("method" <> 'none' and "campaign_id" is not null and "channel" is not null and "platform" is not null))
);
--> statement-breakpoint
CREATE TABLE "c_template"."order_lines" (
	"order_id" text NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" text NOT NULL,
	"variant_id" text,
	"qty" integer NOT NULL,
	"price_paise" bigint NOT NULL,
	"refunded_qty" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "order_lines_pk" PRIMARY KEY("order_id","line_no"),
	CONSTRAINT "order_lines_qty" CHECK ("qty" > 0 and "refunded_qty" between 0 and "qty"),
	CONSTRAINT "order_lines_money" CHECK ("price_paise" >= 0),
	CONSTRAINT "order_lines_product_id_bytes" CHECK (octet_length("product_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."orders" (
	"order_id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone NOT NULL,
	"total_paise" bigint NOT NULL,
	"discount_paise" bigint DEFAULT 0 NOT NULL,
	"discount_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"landing_site" text,
	"utm_source" text,
	"utm_medium" text,
	"utm_campaign" text,
	"referrer_domain" text,
	"customer_key" text,
	"financial_status" text NOT NULL,
	"cancelled_at" timestamp with time zone,
	CONSTRAINT "orders_order_id_bytes" CHECK (octet_length("order_id") <= 128),
	CONSTRAINT "orders_money" CHECK ("total_paise" >= 0 and "discount_paise" >= 0),
	CONSTRAINT "orders_customer_key" CHECK ("customer_key" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "orders_landing_site_bytes" CHECK (octet_length("landing_site") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "c_template"."products" (
	"product_id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"handle" text NOT NULL,
	"mrp_paise" bigint NOT NULL,
	"cost_paise" bigint,
	"stock" integer,
	"status" text NOT NULL,
	"image_url" text,
	"url" text,
	CONSTRAINT "products_product_id_bytes" CHECK (octet_length("product_id") <= 128),
	CONSTRAINT "products_money" CHECK ("mrp_paise" >= 0 and "cost_paise" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."segments" (
	"segment_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"rule" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"size" integer,
	"email_reachable" integer,
	"wa_reachable" integer,
	"ad_audience_ref" text,
	"flows" text[] DEFAULT '{}'::text[] NOT NULL,
	CONSTRAINT "segments_segment_id_bytes" CHECK (octet_length("segment_id") <= 128),
	CONSTRAINT "segments_counts" CHECK ("size" >= 0 and "email_reachable" >= 0 and "wa_reachable" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."social_posts" (
	"post_id" text PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"reach" integer,
	"clicks" integer,
	CONSTRAINT "social_posts_post_id_bytes" CHECK (octet_length("post_id") <= 128),
	CONSTRAINT "social_posts_metrics" CHECK ("reach" >= 0 and "clicks" >= 0)
);
--> statement-breakpoint
CREATE TABLE "c_template"."visibility_weekly" (
	"topic" text NOT NULL,
	"week" date NOT NULL,
	"mention_rate" double precision NOT NULL,
	"owned_citation_rate" double precision NOT NULL,
	"top_competitor" text,
	"competitor_rate" double precision,
	CONSTRAINT "visibility_weekly_pk" PRIMARY KEY("topic","week"),
	CONSTRAINT "visibility_weekly_topic_bytes" CHECK (octet_length("topic") <= 128),
	CONSTRAINT "visibility_weekly_mention_rate_rate" CHECK ("mention_rate" between 0 and 1),
	CONSTRAINT "visibility_weekly_owned_citation_rate_rate" CHECK ("owned_citation_rate" between 0 and 1),
	CONSTRAINT "visibility_weekly_competitor_rate_rate" CHECK ("competitor_rate" between 0 and 1)
);
--> statement-breakpoint
ALTER TABLE "c_template"."creative_daily" ADD CONSTRAINT "creative_daily_creative_fk" FOREIGN KEY ("platform","creative_id") REFERENCES "c_template"."creatives"("platform","creative_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_template"."order_attribution" ADD CONSTRAINT "order_attribution_order_fk" FOREIGN KEY ("order_id") REFERENCES "c_template"."orders"("order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_template"."order_lines" ADD CONSTRAINT "order_lines_order_fk" FOREIGN KEY ("order_id") REFERENCES "c_template"."orders"("order_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ad_daily_date" ON "c_template"."ad_daily" USING btree ("date");--> statement-breakpoint
CREATE INDEX "campaigns_utm" ON "c_template"."campaigns" USING btree (lower("utm_campaign"));--> statement-breakpoint
CREATE INDEX "campaigns_coupon" ON "c_template"."campaigns" USING btree (upper("coupon_code"));--> statement-breakpoint
CREATE INDEX "order_lines_product" ON "c_template"."order_lines" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "orders_created_at" ON "c_template"."orders" USING btree ("created_at");
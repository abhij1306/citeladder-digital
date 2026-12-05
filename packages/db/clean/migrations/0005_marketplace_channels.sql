CREATE TABLE "c_template"."listings" (
	"channel" text NOT NULL,
	"product_id" text NOT NULL,
	"channel_product_id" text NOT NULL,
	"price_paise" bigint NOT NULL,
	"mrp_paise" bigint NOT NULL,
	"stock" integer,
	"status" text NOT NULL,
	"available" boolean,
	"title" text,
	"bullet_points" text[] DEFAULT '{}'::text[] NOT NULL,
	"image_count" integer,
	"observed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "listings_pk" PRIMARY KEY("channel","product_id"),
	CONSTRAINT "listings_channel" CHECK ("channel" in ('amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa')),
	CONSTRAINT "listings_status" CHECK ("status" in ('active', 'inactive', 'suppressed', 'out_of_stock')),
	CONSTRAINT "listings_money" CHECK ("price_paise" >= 0 and "mrp_paise" >= 0),
	CONSTRAINT "listings_counts" CHECK ("stock" >= 0 and "image_count" >= 0),
	CONSTRAINT "listings_title_bytes" CHECK (octet_length("title") <= 2048),
	CONSTRAINT "listings_channel_product_id_bytes" CHECK (octet_length("channel_product_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."marketplace_fees" (
	"fee_id" text PRIMARY KEY NOT NULL,
	"channel" text NOT NULL,
	"order_id" text,
	"line_no" integer,
	"settlement_ref" text,
	"posted_at" timestamp with time zone NOT NULL,
	"commission_paise" bigint DEFAULT 0 NOT NULL,
	"fixed_fee_paise" bigint DEFAULT 0 NOT NULL,
	"shipping_paise" bigint DEFAULT 0 NOT NULL,
	"returns_paise" bigint DEFAULT 0 NOT NULL,
	"ad_deduction_paise" bigint DEFAULT 0 NOT NULL,
	"tax_on_fees_paise" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "marketplace_fees_channel" CHECK ("channel" in ('amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa')),
	CONSTRAINT "marketplace_fees_target" CHECK (("order_id" is not null and "line_no" is not null) or ("order_id" is null and "line_no" is null and "settlement_ref" is not null)),
	CONSTRAINT "marketplace_fees_money" CHECK ("commission_paise" >= 0 and "fixed_fee_paise" >= 0 and "shipping_paise" >= 0 and "returns_paise" >= 0 and "ad_deduction_paise" >= 0 and "tax_on_fees_paise" >= 0),
	CONSTRAINT "marketplace_fees_fee_id_bytes" CHECK (octet_length("fee_id") <= 128),
	CONSTRAINT "marketplace_fees_settlement_ref_bytes" CHECK (octet_length("settlement_ref") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."product_channel_map" (
	"channel" text NOT NULL,
	"channel_product_id" text NOT NULL,
	"product_id" text,
	"match_status" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_channel_map_pk" PRIMARY KEY("channel","channel_product_id"),
	CONSTRAINT "product_channel_map_channel" CHECK ("channel" in ('amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa')),
	CONSTRAINT "product_channel_map_status" CHECK ("match_status" in ('confirmed', 'suggested', 'unmatched')),
	CONSTRAINT "product_channel_map_matched" CHECK (("match_status" = 'unmatched') = ("product_id" is null)),
	CONSTRAINT "product_channel_map_channel_product_id_bytes" CHECK (octet_length("channel_product_id") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."report_imports" (
	"import_id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"channel" text NOT NULL,
	"report_type" text NOT NULL,
	"period_from" date NOT NULL,
	"period_to" date NOT NULL,
	"state" text NOT NULL,
	"rows_read" integer NOT NULL,
	"rows_rejected" integer NOT NULL,
	"rejections" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"uploaded_by" text NOT NULL,
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "report_imports_channel" CHECK ("channel" in ('shopify', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa')),
	CONSTRAINT "report_imports_state" CHECK ("state" in ('imported', 'rejected')),
	CONSTRAINT "report_imports_period" CHECK ("period_to" > "period_from"),
	CONSTRAINT "report_imports_rows" CHECK ("rows_rejected" between 0 and "rows_read"),
	CONSTRAINT "report_imports_rejections" CHECK (jsonb_typeof("rejections") = 'array' and jsonb_array_length("rejections") <= 200 and not jsonb_path_exists("rejections", '$[*] ? (@.type() != "object" || !exists(@.row) || !exists(@.reason) || @.row.type() != "number" || @.reason.type() != "string" || !(@.reason like_regex "^.{0,240}$" flag "s") || exists(@.keyvalue() ? (@.key != "row" && @.key != "reason")))')),
	CONSTRAINT "report_imports_report_type_bytes" CHECK (octet_length("report_type") <= 128),
	CONSTRAINT "report_imports_uploaded_by_bytes" CHECK (octet_length("uploaded_by") <= 128)
);
--> statement-breakpoint
CREATE TABLE "c_template"."search_term_daily" (
	"platform" text NOT NULL,
	"campaign_id" text NOT NULL,
	"search_term" text NOT NULL,
	"date" date NOT NULL,
	"spend_paise" bigint NOT NULL,
	"impressions" bigint NOT NULL,
	"clicks" bigint NOT NULL,
	"platform_orders" double precision NOT NULL,
	"platform_revenue_paise" bigint NOT NULL,
	CONSTRAINT "search_term_daily_pk" PRIMARY KEY("platform","campaign_id","search_term","date"),
	CONSTRAINT "search_term_daily_platform" CHECK ("platform" in ('meta', 'google', 'amazon_ads', 'flipkart_ads')),
	CONSTRAINT "search_term_daily_metrics" CHECK ("spend_paise" >= 0 and "impressions" >= 0 and "clicks" >= 0 and "platform_orders" >= 0 and "platform_revenue_paise" >= 0),
	CONSTRAINT "search_term_daily_orders_finite" CHECK ("platform_orders" < 'Infinity'::double precision),
	CONSTRAINT "search_term_daily_campaign_id_bytes" CHECK (octet_length("campaign_id") <= 128),
	CONSTRAINT "search_term_daily_search_term_bytes" CHECK (octet_length("search_term") <= 128)
);
--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" DROP CONSTRAINT "ad_daily_platform";--> statement-breakpoint
ALTER TABLE "c_template"."campaigns" DROP CONSTRAINT "campaigns_platform";--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD COLUMN "product_id" text;--> statement-breakpoint
ALTER TABLE "c_template"."orders" ADD COLUMN "channel" text DEFAULT 'shopify' NOT NULL;--> statement-breakpoint
ALTER TABLE "c_template"."orders" ADD COLUMN "region_state" text;--> statement-breakpoint
ALTER TABLE "c_template"."listings" ADD CONSTRAINT "listings_product_fk" FOREIGN KEY ("product_id") REFERENCES "c_template"."products"("product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_template"."marketplace_fees" ADD CONSTRAINT "marketplace_fees_line_fk" FOREIGN KEY ("order_id","line_no") REFERENCES "c_template"."order_lines"("order_id","line_no") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "c_template"."product_channel_map" ADD CONSTRAINT "product_channel_map_product_fk" FOREIGN KEY ("product_id") REFERENCES "c_template"."products"("product_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "marketplace_fees_order" ON "c_template"."marketplace_fees" USING btree ("order_id","line_no");--> statement-breakpoint
CREATE INDEX "marketplace_fees_posted_at" ON "c_template"."marketplace_fees" USING btree ("channel","posted_at");--> statement-breakpoint
CREATE INDEX "product_channel_map_product" ON "c_template"."product_channel_map" USING btree ("product_id","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "report_imports_period_once" ON "c_template"."report_imports" USING btree ("channel","report_type","period_from","period_to") WHERE "state" = 'imported';--> statement-breakpoint
CREATE INDEX "search_term_daily_date" ON "c_template"."search_term_daily" USING btree ("date");--> statement-breakpoint
CREATE INDEX "orders_channel_created_at" ON "c_template"."orders" USING btree ("channel","created_at");--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD CONSTRAINT "ad_daily_product" CHECK ("product_id" is null or "platform" in ('amazon_ads', 'flipkart_ads'));--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD CONSTRAINT "ad_daily_product_id_bytes" CHECK (octet_length("product_id") <= 128);--> statement-breakpoint
ALTER TABLE "c_template"."ad_daily" ADD CONSTRAINT "ad_daily_platform" CHECK ("platform" in ('meta', 'google', 'amazon_ads', 'flipkart_ads'));--> statement-breakpoint
ALTER TABLE "c_template"."campaigns" ADD CONSTRAINT "campaigns_platform" CHECK ("platform" in ('meta', 'google', 'whatsapp', 'email', 'social', 'amazon_ads', 'flipkart_ads'));--> statement-breakpoint
ALTER TABLE "c_template"."orders" ADD CONSTRAINT "orders_channel" CHECK ("channel" in ('shopify', 'amazon', 'flipkart', 'blinkit', 'zepto', 'instamart', 'myntra', 'nykaa'));--> statement-breakpoint
ALTER TABLE "c_template"."orders" ADD CONSTRAINT "orders_region_state_bytes" CHECK (octet_length("region_state") <= 128);--> statement-breakpoint
ALTER TABLE "c_template"."orders" ADD CONSTRAINT "orders_marketplace_buyer_free" CHECK ("channel" = 'shopify' or ("customer_key" is null and "landing_site" is null and "referrer_domain" is null));
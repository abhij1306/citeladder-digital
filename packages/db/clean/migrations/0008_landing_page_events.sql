CREATE TABLE "c_template"."landing_page_events_daily" (
	"date" date NOT NULL,
	"landing_page" text NOT NULL,
	"device" text NOT NULL,
	"event" text NOT NULL,
	"sessions" bigint NOT NULL,
	CONSTRAINT "landing_page_events_daily_pk" PRIMARY KEY("date","landing_page","device","event"),
	CONSTRAINT "landing_page_events_daily_device" CHECK ("device" in ('mobile', 'desktop', 'tablet', 'other')),
	CONSTRAINT "landing_page_events_daily_event" CHECK ("event" in ('session', 'view_item', 'add_to_cart', 'begin_checkout', 'purchase', 'form_start', 'generate_lead', 'click_to_call')),
	CONSTRAINT "landing_page_events_daily_page_bytes" CHECK (octet_length("landing_page") <= 512),
	CONSTRAINT "landing_page_events_daily_sessions" CHECK ("sessions" >= 0)
);
--> statement-breakpoint
CREATE INDEX "landing_page_events_daily_page" ON "c_template"."landing_page_events_daily" USING btree ("landing_page","date");
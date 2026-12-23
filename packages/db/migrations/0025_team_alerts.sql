CREATE TABLE "core"."alert_recipients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"channel" text NOT NULL,
	"address" text NOT NULL,
	"alerts" boolean NOT NULL,
	"daily_summary" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_recipients_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "alert_recipients_address" UNIQUE("client_id","channel","address"),
	CONSTRAINT "alert_recipients_channel" CHECK ("channel" in ('email', 'whatsapp')),
	CONSTRAINT "alert_recipients_address_bytes" CHECK (octet_length("address") <= 320)
);
--> statement-breakpoint
CREATE TABLE "core"."alert_rules" (
	"client_id" text NOT NULL,
	"rule" text NOT NULL,
	"enabled" boolean NOT NULL,
	"threshold" integer,
	CONSTRAINT "alert_rules_pk" PRIMARY KEY("client_id","rule"),
	CONSTRAINT "alert_rules_rule" CHECK ("rule" in ('connection_down', 'spend_spike', 'cost_per_order_rise', 'revenue_drop', 'ads_on_low_stock', 'high_priority_action')),
	CONSTRAINT "alert_rules_threshold" CHECK ("threshold" > 0)
);
--> statement-breakpoint
CREATE TABLE "core"."alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"rule" text NOT NULL,
	"subject" text NOT NULL,
	"title" text NOT NULL,
	"detail" text NOT NULL,
	"path" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alerts_rule" CHECK ("rule" in ('connection_down', 'spend_spike', 'cost_per_order_rise', 'revenue_drop', 'ads_on_low_stock', 'high_priority_action')),
	CONSTRAINT "alerts_subject_bytes" CHECK (octet_length("subject") <= 2048),
	CONSTRAINT "alerts_title_chars" CHECK (char_length("title") between 1 and 300),
	CONSTRAINT "alerts_detail_chars" CHECK (char_length("detail") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "core"."team_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"recipient_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"ref" text NOT NULL,
	"message" jsonb NOT NULL,
	"state" text DEFAULT 'queued' NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_messages_once" UNIQUE("recipient_id","kind","ref"),
	CONSTRAINT "team_messages_kind" CHECK ("kind" in ('alert', 'daily_summary', 'test')),
	CONSTRAINT "team_messages_state" CHECK ("state" in ('queued', 'sending', 'sent', 'failed')),
	CONSTRAINT "team_messages_message_bytes" CHECK (octet_length("message"::text) <= 16384)
);
--> statement-breakpoint
ALTER TABLE "core"."alert_recipients" ADD CONSTRAINT "alert_recipients_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."alert_rules" ADD CONSTRAINT "alert_rules_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."alerts" ADD CONSTRAINT "alerts_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."team_messages" ADD CONSTRAINT "team_messages_recipient_fk" FOREIGN KEY ("client_id","recipient_id") REFERENCES "core"."alert_recipients"("client_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "alerts_client_created" ON "core"."alerts" USING btree ("client_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "team_messages_open" ON "core"."team_messages" USING btree ("client_id","created_at") WHERE "state" in ('queued', 'sending');
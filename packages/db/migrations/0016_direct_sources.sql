ALTER TABLE "core"."connections" ADD CONSTRAINT "connections_client_id" UNIQUE("client_id","id");--> statement-breakpoint
CREATE TABLE "core"."direct_sources" (
	"client_id" text NOT NULL,
	"source" text NOT NULL,
	"connection_id" uuid NOT NULL,
	"auth" text NOT NULL,
	"settings" jsonb NOT NULL,
	"credentials_set_at" timestamp with time zone DEFAULT now() NOT NULL,
	"test" jsonb,
	"tested_at" timestamp with time zone,
	"pull_state" text DEFAULT 'waiting' NOT NULL,
	"pull_note" text,
	"run_id" uuid,
	"pulled_at" timestamp with time zone,
	"progress_at" timestamp with time zone,
	"lease_holder" text,
	"lease_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "direct_sources_pk" PRIMARY KEY("client_id","source"),
	CONSTRAINT "direct_sources_source" CHECK ("source" in ('shopify', 'facebook_marketing', 'google_ads')),
	CONSTRAINT "direct_sources_auth" CHECK ("auth" in ('app', 'token', 'service_account', 'oauth')),
	CONSTRAINT "direct_sources_pull_state" CHECK ("pull_state" in ('waiting', 'running', 'done', 'failed')),
	CONSTRAINT "direct_sources_settings_object" CHECK (jsonb_typeof("settings") = 'object'),
	CONSTRAINT "direct_sources_tested" CHECK (("test" is null) = ("tested_at" is null)),
	CONSTRAINT "direct_sources_lease" CHECK (("lease_holder" is null) = ("lease_until" is null)),
	CONSTRAINT "direct_sources_note_bytes" CHECK (octet_length("pull_note") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "core"."source_cursors" (
	"client_id" text NOT NULL,
	"source" text NOT NULL,
	"stream" text NOT NULL,
	"state" jsonb NOT NULL,
	"records" bigint DEFAULT 0 NOT NULL,
	"run_id" uuid NOT NULL,
	"done" boolean NOT NULL,
	"saved_at" timestamp with time zone NOT NULL,
	CONSTRAINT "source_cursors_pk" PRIMARY KEY("client_id","source","stream"),
	CONSTRAINT "source_cursors_state_object" CHECK (jsonb_typeof("state") = 'object')
);
--> statement-breakpoint
ALTER TABLE "core"."direct_sources" ADD CONSTRAINT "direct_sources_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."direct_sources" ADD CONSTRAINT "direct_sources_connection_fk" FOREIGN KEY ("client_id","connection_id") REFERENCES "core"."connections"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."source_cursors" ADD CONSTRAINT "source_cursors_source_fk" FOREIGN KEY ("client_id","source") REFERENCES "core"."direct_sources"("client_id","source") ON DELETE cascade ON UPDATE no action;
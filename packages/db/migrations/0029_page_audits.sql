CREATE TABLE "core"."client_sites" (
	"client_id" text NOT NULL,
	"host" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_sites_client_id_host_pk" PRIMARY KEY("client_id","host"),
	CONSTRAINT "client_sites_host" CHECK ("host" ~ '^[a-z0-9.-]{4,253}$')
);
--> statement-breakpoint
CREATE TABLE "core"."page_audits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"url" text NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"error" text,
	"report" jsonb,
	"requested_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "page_audits_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "page_audits_status" CHECK ("status" in ('running', 'done', 'failed')),
	CONSTRAINT "page_audits_url_length" CHECK (char_length("url") <= 2048),
	CONSTRAINT "page_audits_finished" CHECK (("status" = 'done') = ("report" is not null) and ("status" = 'failed') = ("error" is not null) and ("status" = 'running') = ("finished_at" is null))
);
--> statement-breakpoint
CREATE TABLE "core"."page_findings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"audit_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"key" text NOT NULL,
	"area" text NOT NULL,
	"severity" text NOT NULL,
	"problem" text NOT NULL,
	"evidence" text NOT NULL,
	"fix" text NOT NULL,
	CONSTRAINT "page_findings_audit_key" UNIQUE("audit_id","key"),
	CONSTRAINT "page_findings_area" CHECK ("area" in ('message', 'trust', 'speed', 'mobile', 'forms')),
	CONSTRAINT "page_findings_severity" CHECK ("severity" in ('high', 'medium', 'low'))
);
--> statement-breakpoint
ALTER TABLE "core"."client_sites" ADD CONSTRAINT "client_sites_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_audits" ADD CONSTRAINT "page_audits_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_audits" ADD CONSTRAINT "page_audits_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_findings" ADD CONSTRAINT "page_findings_client_id_audit_id_page_audits_client_id_id_fk" FOREIGN KEY ("client_id","audit_id") REFERENCES "core"."page_audits"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_audits_client_created" ON "core"."page_audits" USING btree ("client_id","created_at" DESC NULLS LAST);
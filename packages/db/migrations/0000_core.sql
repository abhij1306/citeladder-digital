CREATE SCHEMA "core";
--> statement-breakpoint
CREATE TABLE "core"."action_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"action_id" uuid NOT NULL,
	"type" text NOT NULL,
	"actor" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_events_type" CHECK ("type" in ('created', 'approved', 'edited', 'declined', 'executed', 'execution_failed', 'measured', 'note'))
);
--> statement-breakpoint
CREATE TABLE "core"."actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"check_key" text NOT NULL,
	"run_id" uuid,
	"title" text NOT NULL,
	"priority" text NOT NULL,
	"est_impact_paise_month" bigint,
	"impact_kind" text NOT NULL,
	"confidence" text NOT NULL,
	"finding" text NOT NULL,
	"evidence" jsonb NOT NULL,
	"reasoning" jsonb NOT NULL,
	"proposal" jsonb NOT NULL,
	"measurement" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"status" text DEFAULT 'to_review' NOT NULL,
	"owner_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actions_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "actions_status" CHECK ("status" in ('to_review', 'approved', 'executing', 'measuring', 'verified', 'no_effect', 'declined', 'failed')),
	CONSTRAINT "actions_priority" CHECK ("priority" in ('high', 'medium', 'low')),
	CONSTRAINT "actions_impact_kind" CHECK ("impact_kind" in ('revenue', 'protects_spend', 'eligibility', 'visibility', 'conversion', 'measurement')),
	CONSTRAINT "actions_confidence" CHECK ("confidence" in ('high', 'medium', 'low')),
	CONSTRAINT "actions_fingerprint_bytes" CHECK (octet_length("fingerprint") <= 200),
	CONSTRAINT "actions_est_impact_nonnegative" CHECK ("est_impact_paise_month" is null or "est_impact_paise_month" >= 0),
	CONSTRAINT "actions_json_shapes" CHECK (jsonb_typeof("evidence") = 'array' and jsonb_typeof("reasoning") = 'array' and jsonb_typeof("proposal") = 'object' and jsonb_typeof("measurement") = 'object')
);
--> statement-breakpoint
CREATE TABLE "core"."agent_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"check_key" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd_micros" bigint DEFAULT 0 NOT NULL,
	"actions_raised" integer DEFAULT 0 NOT NULL,
	"error" text,
	"transcript_ref" text,
	CONSTRAINT "agent_runs_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "agent_runs_status" CHECK ("status" in ('running', 'ok', 'failed', 'budget_stopped')),
	CONSTRAINT "agent_runs_finished_when_done" CHECK (("status" = 'running') = ("finished_at" is null)),
	CONSTRAINT "agent_runs_counts" CHECK ("tokens_in" >= 0 and "tokens_out" >= 0 and "cost_usd_micros" >= 0 and "actions_raised" >= 0)
);
--> statement-breakpoint
CREATE TABLE "core"."audit_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "core"."audit_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"actor" text NOT NULL,
	"verb" text NOT NULL,
	"target" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "core"."checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"check_key" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"schedule_cron" text NOT NULL,
	"thresholds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"token_budget" integer NOT NULL,
	CONSTRAINT "checks_client_check" UNIQUE("client_id","check_key"),
	CONSTRAINT "checks_check_key" CHECK ("check_key" in ('revenue_truth', 'profit_by_product', 'feed_audit', 'paid_vs_ai_answers', 'creative_fatigue', 'customer_voice_copy', 'lifecycle_gaps', 'budget_anomalies', 'incrementality_plan')),
	CONSTRAINT "checks_token_budget" CHECK ("token_budget" > 0),
	CONSTRAINT "checks_thresholds_object" CHECK (jsonb_typeof("thresholds") = 'object')
);
--> statement-breakpoint
CREATE TABLE "core"."clients" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"currency" text DEFAULT 'INR' NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clients_id_slug" CHECK ("id" ~ '^[a-z0-9_]{2,32}$'),
	CONSTRAINT "clients_currency_inr" CHECK ("currency" in ('INR')),
	CONSTRAINT "clients_name_length" CHECK (char_length("name") between 1 and 120)
);
--> statement-breakpoint
CREATE TABLE "core"."connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"kind" text NOT NULL,
	"external_ref" text NOT NULL,
	"method" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"secret_ref" text,
	"state" text DEFAULT 'off' NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "connections_client_kind_ref" UNIQUE("client_id","kind","external_ref"),
	CONSTRAINT "connections_kind" CHECK ("kind" in ('shopify', 'google_ads', 'meta_ads', 'ga4', 'citeladder', 'listmonk', 'chatwoot', 'twenty', 'n8n', 'postiz', 'whatsapp')),
	CONSTRAINT "connections_state" CHECK ("state" in ('healthy', 'attention', 'off'))
);
--> statement-breakpoint
CREATE TABLE "core"."users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_role" CHECK ("role" in ('admin', 'marketer')),
	CONSTRAINT "users_email_bytes" CHECK (octet_length("email") <= 320),
	CONSTRAINT "users_email_lower" CHECK ("email" = lower("email"))
);
--> statement-breakpoint
ALTER TABLE "core"."action_events" ADD CONSTRAINT "action_events_action_fk" FOREIGN KEY ("client_id","action_id") REFERENCES "core"."actions"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."actions" ADD CONSTRAINT "actions_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."actions" ADD CONSTRAINT "actions_check_fk" FOREIGN KEY ("client_id","check_key") REFERENCES "core"."checks"("client_id","check_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."actions" ADD CONSTRAINT "actions_run_fk" FOREIGN KEY ("client_id","run_id") REFERENCES "core"."agent_runs"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."agent_runs" ADD CONSTRAINT "agent_runs_check_fk" FOREIGN KEY ("client_id","check_key") REFERENCES "core"."checks"("client_id","check_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."checks" ADD CONSTRAINT "checks_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."connections" ADD CONSTRAINT "connections_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "action_events_action_at" ON "core"."action_events" USING btree ("action_id","at");--> statement-breakpoint
CREATE INDEX "actions_client_status_created" ON "core"."actions" USING btree ("client_id","status","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "actions_open_fingerprint" ON "core"."actions" USING btree ("client_id","fingerprint") WHERE "status" in ('to_review', 'approved', 'executing', 'measuring');--> statement-breakpoint
CREATE INDEX "agent_runs_client_check_started" ON "core"."agent_runs" USING btree ("client_id","check_key","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "audit_log_at" ON "core"."audit_log" USING btree ("at" DESC NULLS LAST);
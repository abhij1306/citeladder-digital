CREATE TABLE "core"."skill_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"skill_key" text NOT NULL,
	"inputs" jsonb NOT NULL,
	"started_by" uuid NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"tokens_in" integer DEFAULT 0 NOT NULL,
	"tokens_out" integer DEFAULT 0 NOT NULL,
	"cost_usd_micros" bigint DEFAULT 0 NOT NULL,
	"report" jsonb,
	"report_md" text,
	"error" text,
	CONSTRAINT "skill_runs_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "skill_runs_status" CHECK ("status" in ('queued', 'running', 'ok', 'failed', 'budget_stopped')),
	CONSTRAINT "skill_runs_finished_when_done" CHECK (("status" in ('queued', 'running')) = ("finished_at" is null)),
	CONSTRAINT "skill_runs_counts" CHECK ("tokens_in" >= 0 and "tokens_out" >= 0 and "cost_usd_micros" >= 0),
	CONSTRAINT "skill_runs_inputs_object" CHECK (jsonb_typeof("inputs") = 'object'),
	CONSTRAINT "skill_runs_error_length" CHECK (char_length("error") <= 2048)
);
--> statement-breakpoint
CREATE TABLE "core"."skills" (
	"skill_key" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"description" text NOT NULL,
	"check_key" text NOT NULL,
	"inputs_schema" jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"token_budget" integer NOT NULL,
	"version" integer NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skills_key" CHECK ("skill_key" ~ '^[a-z][a-z0-9_]{1,39}$'),
	CONSTRAINT "skills_check_key" CHECK ("check_key" in ('revenue_truth', 'profit_by_product', 'feed_audit', 'paid_vs_ai_answers', 'creative_fatigue', 'customer_voice_copy', 'lifecycle_gaps', 'budget_anomalies', 'incrementality_plan')),
	CONSTRAINT "skills_title_length" CHECK (char_length("title") between 1 and 80),
	CONSTRAINT "skills_description_length" CHECK (char_length("description") between 1 and 300),
	CONSTRAINT "skills_token_budget" CHECK ("token_budget" > 0),
	CONSTRAINT "skills_version" CHECK ("version" > 0),
	CONSTRAINT "skills_inputs_object" CHECK (jsonb_typeof("inputs_schema") = 'object')
);
--> statement-breakpoint
ALTER TABLE "core"."actions" ADD COLUMN "skill_run_id" uuid;--> statement-breakpoint
ALTER TABLE "core"."clients" ADD COLUMN "skill_daily_cap_paise" bigint DEFAULT 150000 NOT NULL;--> statement-breakpoint
ALTER TABLE "core"."skill_runs" ADD CONSTRAINT "skill_runs_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."skill_runs" ADD CONSTRAINT "skill_runs_skill_key_skills_skill_key_fk" FOREIGN KEY ("skill_key") REFERENCES "core"."skills"("skill_key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."skill_runs" ADD CONSTRAINT "skill_runs_started_by_users_id_fk" FOREIGN KEY ("started_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "skill_runs_client_started" ON "core"."skill_runs" USING btree ("client_id","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "skill_runs_client_skill_started" ON "core"."skill_runs" USING btree ("client_id","skill_key","started_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "skill_runs_one_open" ON "core"."skill_runs" USING btree ("client_id","skill_key") WHERE "status" in ('queued', 'running');--> statement-breakpoint
ALTER TABLE "core"."actions" ADD CONSTRAINT "actions_skill_run_fk" FOREIGN KEY ("client_id","skill_run_id") REFERENCES "core"."skill_runs"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actions_client_skill_run" ON "core"."actions" USING btree ("client_id","skill_run_id");--> statement-breakpoint
ALTER TABLE "core"."actions" ADD CONSTRAINT "actions_one_raiser" CHECK ("run_id" is null or "skill_run_id" is null);--> statement-breakpoint
ALTER TABLE "core"."clients" ADD CONSTRAINT "clients_skill_cap_nonnegative" CHECK ("skill_daily_cap_paise" >= 0);
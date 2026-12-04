ALTER TABLE "core"."agent_runs" ADD COLUMN "summary" text;--> statement-breakpoint
ALTER TABLE "core"."agent_runs" ADD CONSTRAINT "agent_runs_summary_length" CHECK (char_length("summary") <= 300);
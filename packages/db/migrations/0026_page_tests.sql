CREATE TABLE "core"."page_tests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"hypothesis" text NOT NULL,
	"change" text NOT NULL,
	"page" text NOT NULL,
	"variant_page" text,
	"goal" text NOT NULL,
	"design" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"lift_percent" integer NOT NULL,
	"result_source" text,
	"control_sessions" integer,
	"control_conversions" integer,
	"variant_sessions" integer,
	"variant_conversions" integer,
	"decision" text,
	"decision_note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"cancelled_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_tests_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "page_tests_goal" CHECK ("goal" in ('purchase', 'generate_lead', 'click_to_call')),
	CONSTRAINT "page_tests_design" CHECK ("design" in ('before_after', 'two_pages', 'entered')),
	CONSTRAINT "page_tests_decision" CHECK ("decision" in ('keep', 'revert', 'retest')),
	CONSTRAINT "page_tests_dates" CHECK ("ends_on" >= "starts_on"),
	CONSTRAINT "page_tests_lift" CHECK ("lift_percent" between 1 and 500),
	CONSTRAINT "page_tests_page_bytes" CHECK (octet_length("page") <= 512),
	CONSTRAINT "page_tests_variant_page" CHECK (("design" = 'two_pages') = ("variant_page" is not null) and "variant_page" is distinct from "page"),
	CONSTRAINT "page_tests_result_source" CHECK (("design" = 'entered') = ("result_source" is not null)),
	CONSTRAINT "page_tests_results" CHECK (num_nonnulls("control_sessions", "control_conversions", "variant_sessions", "variant_conversions") = 0 or ("design" = 'entered' and num_nonnulls("control_sessions", "control_conversions", "variant_sessions", "variant_conversions") = 4 and "control_conversions" between 0 and "control_sessions" and "variant_conversions" between 0 and "variant_sessions")),
	CONSTRAINT "page_tests_decided" CHECK (num_nonnulls("decision", "decided_by", "decided_at") in (0, 3))
);
--> statement-breakpoint
ALTER TABLE "core"."page_tests" ADD CONSTRAINT "page_tests_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_tests" ADD CONSTRAINT "page_tests_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."page_tests" ADD CONSTRAINT "page_tests_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_tests_client_starts" ON "core"."page_tests" USING btree ("client_id","starts_on" DESC NULLS LAST);
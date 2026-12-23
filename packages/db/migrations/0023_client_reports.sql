CREATE TABLE "core"."agency_profile" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"name" text NOT NULL,
	"contact" text DEFAULT '' NOT NULL,
	"logo" "bytea",
	"logo_type" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agency_profile_single" CHECK ("id" = 1),
	CONSTRAINT "agency_profile_logo_type" CHECK ("logo_type" in ('image/png', 'image/jpeg')),
	CONSTRAINT "agency_profile_logo_whole" CHECK (("logo" is null) = ("logo_type" is null)),
	CONSTRAINT "agency_profile_logo_bytes" CHECK (octet_length("logo") <= 512000)
);
--> statement-breakpoint
CREATE TABLE "core"."client_reports" (
	"client_id" text NOT NULL,
	"month" date NOT NULL,
	"summary" text NOT NULL,
	"hidden" uuid[] DEFAULT '{}' NOT NULL,
	"snapshot" jsonb NOT NULL,
	"changed_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_reports_pk" PRIMARY KEY("client_id","month"),
	CONSTRAINT "client_reports_month_first_day" CHECK (extract(day from "month") = 1)
);
--> statement-breakpoint
ALTER TABLE "core"."goals" DROP CONSTRAINT "goals_metric";--> statement-breakpoint
ALTER TABLE "core"."plan_items" DROP CONSTRAINT "plan_items_metric";--> statement-breakpoint
ALTER TABLE "core"."plan_items" ADD COLUMN "done_on" date;--> statement-breakpoint
ALTER TABLE "core"."client_reports" ADD CONSTRAINT "client_reports_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."client_reports" ADD CONSTRAINT "client_reports_changed_by_users_id_fk" FOREIGN KEY ("changed_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."goals" ADD CONSTRAINT "goals_metric" CHECK ("metric" in ('store_revenue', 'attributed_revenue', 'leads', 'qualified_leads', 'customers', 'spend', 'cost_per_order', 'cost_per_lead', 'cost_per_qualified_lead'));--> statement-breakpoint
ALTER TABLE "core"."plan_items" ADD CONSTRAINT "plan_items_metric" CHECK ("metric" in ('store_revenue', 'attributed_revenue', 'leads', 'qualified_leads', 'customers', 'spend', 'cost_per_order', 'cost_per_lead', 'cost_per_qualified_lead'));
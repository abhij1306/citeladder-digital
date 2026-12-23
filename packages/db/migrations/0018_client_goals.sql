CREATE TABLE "core"."goals" (
	"client_id" text NOT NULL,
	"month" date NOT NULL,
	"metric" text NOT NULL,
	"value" bigint NOT NULL,
	"set_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "goals_pk" PRIMARY KEY("client_id","month","metric"),
	CONSTRAINT "goals_metric" CHECK ("metric" in ('store_revenue', 'attributed_revenue', 'spend', 'cost_per_order')),
	CONSTRAINT "goals_value_positive" CHECK ("value" > 0),
	CONSTRAINT "goals_month_first_day" CHECK (extract(day from "month") = 1)
);
--> statement-breakpoint
ALTER TABLE "core"."goals" ADD CONSTRAINT "goals_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."goals" ADD CONSTRAINT "goals_set_by_users_id_fk" FOREIGN KEY ("set_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;
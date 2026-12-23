CREATE TABLE "core"."plan_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"action_id" uuid,
	"title" text,
	"status" text,
	"outcome" text,
	"why" text,
	"metric" text,
	"due_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_items_client_action" UNIQUE("client_id","action_id"),
	CONSTRAINT "plan_items_status" CHECK ("status" in ('planned', 'in_progress', 'done', 'dropped')),
	CONSTRAINT "plan_items_metric" CHECK ("metric" in ('store_revenue', 'attributed_revenue', 'spend', 'cost_per_order')),
	CONSTRAINT "plan_items_action_or_work" CHECK (("action_id" is not null and "title" is null and "status" is null and "outcome" is null) or ("action_id" is null and "title" is not null and "status" is not null)),
	CONSTRAINT "plan_items_title_length" CHECK (char_length("title") between 1 and 140),
	CONSTRAINT "plan_items_text_length" CHECK ((char_length("why") <= 500) is not false and (char_length("outcome") <= 500) is not false)
);
--> statement-breakpoint
ALTER TABLE "core"."plan_items" ADD CONSTRAINT "plan_items_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."plan_items" ADD CONSTRAINT "plan_items_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."plan_items" ADD CONSTRAINT "plan_items_action_fk" FOREIGN KEY ("client_id","action_id") REFERENCES "core"."actions"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "plan_items_client_due" ON "core"."plan_items" USING btree ("client_id","due_on");
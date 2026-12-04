CREATE TABLE "core"."clean_migrations" (
	"client_id" text NOT NULL,
	"tag" text NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clean_migrations_pk" PRIMARY KEY("client_id","tag")
);
--> statement-breakpoint
ALTER TABLE "core"."clean_migrations" ADD CONSTRAINT "clean_migrations_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;
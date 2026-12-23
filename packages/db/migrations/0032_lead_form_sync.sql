CREATE TABLE "core"."lead_form_sync" (
	"client_id" text PRIMARY KEY NOT NULL,
	"enabled_by" text NOT NULL,
	"enabled_at" timestamp with time zone NOT NULL,
	"meta_read_at" timestamp with time zone,
	"google_read_at" timestamp with time zone,
	"note" text,
	CONSTRAINT "lead_form_sync_actor_bytes" CHECK (octet_length("enabled_by") <= 320),
	CONSTRAINT "lead_form_sync_note_bytes" CHECK (octet_length("note") <= 2048)
);
--> statement-breakpoint
ALTER TABLE "core"."lead_form_sync" ADD CONSTRAINT "lead_form_sync_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;
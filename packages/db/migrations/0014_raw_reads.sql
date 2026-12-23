CREATE TABLE "core"."raw_reads" (
	"client_id" text NOT NULL,
	"stream" text NOT NULL,
	"read_to_at" timestamp with time zone NOT NULL,
	"read_to_id" text NOT NULL,
	"rows_read" bigint NOT NULL,
	"read_from_start_at" timestamp with time zone NOT NULL,
	CONSTRAINT "raw_reads_pk" PRIMARY KEY("client_id","stream")
);
--> statement-breakpoint
ALTER TABLE "core"."raw_reads" ADD CONSTRAINT "raw_reads_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;
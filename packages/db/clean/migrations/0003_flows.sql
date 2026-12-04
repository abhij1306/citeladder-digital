CREATE TABLE "c_template"."flows" (
	"flow_ref" text PRIMARY KEY NOT NULL,
	"workflow_id" text NOT NULL,
	"name" text NOT NULL,
	"template" text,
	"active" boolean NOT NULL,
	"params" jsonb,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flows_flow_ref_bytes" CHECK (octet_length("flow_ref") <= 128),
	CONSTRAINT "flows_workflow_id_bytes" CHECK (octet_length("workflow_id") <= 128)
);

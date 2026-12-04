CREATE TABLE "core"."secrets" (
	"name" text PRIMARY KEY NOT NULL,
	"sealed" text NOT NULL,
	"set_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "secrets_name" CHECK ("name" ~ '^[A-Z][A-Z0-9_]*$' and char_length("name") <= 120),
	CONSTRAINT "secrets_sealed" CHECK (starts_with("sealed", 'v1.'))
);

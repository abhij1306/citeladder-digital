CREATE TABLE "core"."creator_bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"campaign_id" uuid NOT NULL,
	"creator_id" uuid NOT NULL,
	"fee_paise" bigint NOT NULL,
	"product_cost_paise" bigint NOT NULL,
	"coupon_code" text,
	"payment" text DEFAULT 'agreed' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creator_bookings_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "creator_bookings_campaign_creator" UNIQUE("client_id","campaign_id","creator_id"),
	CONSTRAINT "creator_bookings_money" CHECK ("fee_paise" >= 0 and "product_cost_paise" >= 0),
	CONSTRAINT "creator_bookings_coupon_code" CHECK ("coupon_code" ~ '^[A-Z0-9][A-Z0-9_-]{1,31}$'),
	CONSTRAINT "creator_bookings_payment" CHECK ("payment" in ('agreed', 'invoiced', 'paid'))
);
--> statement-breakpoint
CREATE TABLE "core"."creator_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"brief" text NOT NULL,
	"product_id" text,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creator_campaigns_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "creator_campaigns_client_name" UNIQUE("client_id","name"),
	CONSTRAINT "creator_campaigns_name_length" CHECK (char_length("name") between 1 and 120),
	CONSTRAINT "creator_campaigns_kind" CHECK ("kind" in ('influencer', 'ugc')),
	CONSTRAINT "creator_campaigns_brief_length" CHECK (char_length("brief") between 1 and 2000),
	CONSTRAINT "creator_campaigns_product_bytes" CHECK (octet_length("product_id") <= 128),
	CONSTRAINT "creator_campaigns_dates" CHECK ("starts_on" <= "ends_on")
);
--> statement-breakpoint
CREATE TABLE "core"."creator_deliverables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"due_on" date NOT NULL,
	"status" text DEFAULT 'due' NOT NULL,
	"post_url" text,
	"posted_on" date,
	"asset_ref" text,
	"feedback" text,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"rights_kind" text DEFAULT 'none' NOT NULL,
	"rights_starts_on" date,
	"rights_ends_on" date,
	"rights_proof" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creator_deliverables_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "creator_deliverables_kind" CHECK ("kind" in ('reel', 'story', 'post', 'long_video', 'short_video', 'photo')),
	CONSTRAINT "creator_deliverables_status" CHECK ("status" in ('due', 'submitted', 'changes_requested', 'approved', 'posted')),
	CONSTRAINT "creator_deliverables_delivered" CHECK ("status" = 'due' or "asset_ref" is not null or "post_url" is not null),
	CONSTRAINT "creator_deliverables_approved" CHECK (("status" in ('approved', 'posted')) = ("approved_by" is not null) and ("approved_by" is null) = ("approved_at" is null)),
	CONSTRAINT "creator_deliverables_posted" CHECK (("status" = 'posted') = ("posted_on" is not null) and ("status" <> 'posted' or "post_url" is not null)),
	CONSTRAINT "creator_deliverables_feedback" CHECK (("status" = 'changes_requested') = ("feedback" is not null)),
	CONSTRAINT "creator_deliverables_feedback_length" CHECK (char_length("feedback") between 1 and 1000),
	CONSTRAINT "creator_deliverables_post_url" CHECK ("post_url" ~ '^https?://' and octet_length("post_url") <= 2048),
	CONSTRAINT "creator_deliverables_asset_ref" CHECK ("asset_ref" ~ '^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\.(?:png|jpg|webp|gif|mp4|webm)$'),
	CONSTRAINT "creator_deliverables_rights_kind" CHECK ("rights_kind" in ('none', 'organic', 'paid_ads')),
	CONSTRAINT "creator_deliverables_rights" CHECK (("rights_kind" = 'none' and "rights_starts_on" is null and "rights_ends_on" is null and "rights_proof" is null) or ("rights_kind" <> 'none' and "rights_starts_on" is not null and "rights_proof" is not null and ("rights_ends_on" is null or "rights_starts_on" <= "rights_ends_on"))),
	CONSTRAINT "creator_deliverables_rights_proof_length" CHECK (char_length("rights_proof") between 1 and 300)
);
--> statement-breakpoint
CREATE TABLE "core"."creators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_id" text NOT NULL,
	"name" text NOT NULL,
	"platform" text NOT NULL,
	"handle" text NOT NULL,
	"followers" bigint,
	"niche" text,
	"contact_sealed" text,
	"archived_at" timestamp with time zone,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creators_client_id" UNIQUE("client_id","id"),
	CONSTRAINT "creators_name_length" CHECK (char_length("name") between 1 and 120),
	CONSTRAINT "creators_platform" CHECK ("platform" in ('instagram', 'youtube', 'facebook', 'x', 'linkedin', 'other')),
	CONSTRAINT "creators_handle" CHECK ("handle" ~ '^[A-Za-z0-9._-]{1,64}$'),
	CONSTRAINT "creators_followers" CHECK ("followers" >= 0),
	CONSTRAINT "creators_niche_length" CHECK (char_length("niche") between 1 and 80),
	CONSTRAINT "creators_contact_sealed" CHECK (starts_with("contact_sealed", 'v1.')),
	CONSTRAINT "creators_archived_without_contact" CHECK ("archived_at" is null or "contact_sealed" is null)
);
--> statement-breakpoint
ALTER TABLE "core"."creator_bookings" ADD CONSTRAINT "creator_bookings_campaign_fk" FOREIGN KEY ("client_id","campaign_id") REFERENCES "core"."creator_campaigns"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_bookings" ADD CONSTRAINT "creator_bookings_creator_fk" FOREIGN KEY ("client_id","creator_id") REFERENCES "core"."creators"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_campaigns" ADD CONSTRAINT "creator_campaigns_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_campaigns" ADD CONSTRAINT "creator_campaigns_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_deliverables" ADD CONSTRAINT "creator_deliverables_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creator_deliverables" ADD CONSTRAINT "creator_deliverables_booking_fk" FOREIGN KEY ("client_id","booking_id") REFERENCES "core"."creator_bookings"("client_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creators" ADD CONSTRAINT "creators_client_id_clients_id_fk" FOREIGN KEY ("client_id") REFERENCES "core"."clients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "core"."creators" ADD CONSTRAINT "creators_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "core"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creator_bookings_coupon" ON "core"."creator_bookings" USING btree ("client_id","coupon_code") WHERE "coupon_code" is not null;--> statement-breakpoint
CREATE INDEX "creator_bookings_creator" ON "core"."creator_bookings" USING btree ("client_id","creator_id");--> statement-breakpoint
CREATE INDEX "creator_deliverables_booking" ON "core"."creator_deliverables" USING btree ("client_id","booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "creators_client_handle" ON "core"."creators" USING btree ("client_id","platform",lower("handle"));
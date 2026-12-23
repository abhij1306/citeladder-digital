import {
  ASSET_KEY_PATTERN,
  CREATOR_CAMPAIGN_KINDS,
  CREATOR_CODE_PATTERN,
  CREATOR_HANDLE_PATTERN,
  CREATOR_PAYMENTS,
  CREATOR_PLATFORMS,
  CREATOR_SCRIPT_STATES,
  DELIVERABLE_KINDS,
  DELIVERABLE_STATUSES,
  LIMITS,
  USAGE_RIGHTS,
  type CreatorScript,
  type ScriptFacts,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  jsonb,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { adAssets, clients, core, users } from "./schema.ts";
import { SEALED_PREFIX } from "./sealing.ts";
import { literal, matches, maxBytes, nonNegative, oneOf } from "./sql-checks.ts";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const day = (name: string) => date(name, { mode: "string" });
const paise = (name: string) => bigint(name, { mode: "number" });
const clientId = () =>
  text("client_id")
    .notNull()
    .references(() => clients.id);
const createdBy = () =>
  uuid("created_by")
    .notNull()
    .references(() => users.id);

function chars(column: { readonly name: string }, max: number) {
  return sql.raw(`char_length("${column.name}") between 1 and ${max}`);
}

export const creators = core.table(
  "creators",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    name: text("name").notNull(),
    platform: text("platform", { enum: CREATOR_PLATFORMS }).notNull(),
    handle: text("handle").notNull(),
    followers: bigint("followers", { mode: "number" }),
    niche: text("niche"),
    contactSealed: text("contact_sealed"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    createdBy: createdBy(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("creators_client_id").on(t.clientId, t.id),
    uniqueIndex("creators_client_handle").on(t.clientId, t.platform, sql`lower(${t.handle})`),
    check("creators_name_length", chars(t.name, LIMITS.clientNameChars)),
    check("creators_platform", oneOf(t.platform, CREATOR_PLATFORMS)),
    check("creators_handle", matches(t.handle, CREATOR_HANDLE_PATTERN)),
    check("creators_followers", nonNegative(t.followers)),
    check("creators_niche_length", chars(t.niche, LIMITS.creatorNicheChars)),
    check("creators_contact_sealed", sql.raw(`starts_with("contact_sealed", ${literal(SEALED_PREFIX)})`)),
    check("creators_archived_without_contact", sql.raw(`"archived_at" is null or "contact_sealed" is null`)),
  ],
);

export const creatorCampaigns = core.table(
  "creator_campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    name: text("name").notNull(),
    kind: text("kind", { enum: CREATOR_CAMPAIGN_KINDS }).notNull(),
    brief: text("brief").notNull(),
    productId: text("product_id"),
    startsOn: day("starts_on").notNull(),
    endsOn: day("ends_on").notNull(),
    createdBy: createdBy(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("creator_campaigns_client_id").on(t.clientId, t.id),
    unique("creator_campaigns_client_name").on(t.clientId, t.name),
    check("creator_campaigns_name_length", chars(t.name, LIMITS.clientNameChars)),
    check("creator_campaigns_kind", oneOf(t.kind, CREATOR_CAMPAIGN_KINDS)),
    check("creator_campaigns_brief_length", chars(t.brief, LIMITS.creatorBriefChars)),
    check("creator_campaigns_product_bytes", maxBytes(t.productId, LIMITS.externalIdBytes)),
    check("creator_campaigns_dates", sql.raw(`"starts_on" <= "ends_on"`)),
  ],
);

export const creatorBookings = core.table(
  "creator_bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    creatorId: uuid("creator_id").notNull(),
    feePaise: paise("fee_paise").notNull(),
    productCostPaise: paise("product_cost_paise").notNull(),
    couponCode: text("coupon_code"),
    payment: text("payment", { enum: CREATOR_PAYMENTS }).notNull().default("agreed"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("creator_bookings_client_id").on(t.clientId, t.id),
    unique("creator_bookings_campaign_creator").on(t.clientId, t.campaignId, t.creatorId),
    uniqueIndex("creator_bookings_coupon").on(t.clientId, t.couponCode).where(sql.raw(`"coupon_code" is not null`)),
    index("creator_bookings_creator").on(t.clientId, t.creatorId),
    foreignKey({
      name: "creator_bookings_campaign_fk",
      columns: [t.clientId, t.campaignId],
      foreignColumns: [creatorCampaigns.clientId, creatorCampaigns.id],
    }),
    foreignKey({
      name: "creator_bookings_creator_fk",
      columns: [t.clientId, t.creatorId],
      foreignColumns: [creators.clientId, creators.id],
    }),
    check("creator_bookings_money", nonNegative(t.feePaise, t.productCostPaise)),
    check("creator_bookings_coupon_code", matches(t.couponCode, CREATOR_CODE_PATTERN)),
    check("creator_bookings_payment", oneOf(t.payment, CREATOR_PAYMENTS)),
  ],
);

export const creatorScripts = core.table(
  "creator_scripts",
  {
    clientId: text("client_id").notNull(),
    campaignId: uuid("campaign_id").notNull(),
    requestId: uuid("request_id").notNull(),
    state: text("state", { enum: CREATOR_SCRIPT_STATES }).notNull(),
    script: jsonb("script").$type<CreatorScript>(),
    basis: jsonb("basis").$type<ScriptFacts>(),
    error: text("error"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "creator_scripts_pk", columns: [t.clientId, t.campaignId] }),
    foreignKey({
      name: "creator_scripts_campaign_fk",
      columns: [t.clientId, t.campaignId],
      foreignColumns: [creatorCampaigns.clientId, creatorCampaigns.id],
    }),
    check("creator_scripts_state", oneOf(t.state, CREATOR_SCRIPT_STATES)),
    check("creator_scripts_ready", sql.raw(`"state" <> 'ready' or ("script" is not null and "basis" is not null)`)),
    check("creator_scripts_failed", sql.raw(`("state" = 'failed') = ("error" is not null)`)),
    check("creator_scripts_error_bytes", maxBytes(t.error, LIMITS.externalTextBytes)),
  ],
);

export const creatorDeliverables = core.table(
  "creator_deliverables",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    bookingId: uuid("booking_id").notNull(),
    kind: text("kind", { enum: DELIVERABLE_KINDS }).notNull(),
    dueOn: day("due_on").notNull(),
    status: text("status", { enum: DELIVERABLE_STATUSES }).notNull().default("due"),
    postUrl: text("post_url"),
    postedOn: day("posted_on"),
    assetRef: text("asset_ref"),
    feedback: text("feedback"),
    approvedBy: uuid("approved_by").references(() => users.id),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    rightsKind: text("rights_kind", { enum: USAGE_RIGHTS }).notNull().default("none"),
    rightsStartsOn: day("rights_starts_on"),
    rightsEndsOn: day("rights_ends_on"),
    rightsProof: text("rights_proof"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("creator_deliverables_client_id").on(t.clientId, t.id),
    index("creator_deliverables_booking").on(t.clientId, t.bookingId),
    foreignKey({
      name: "creator_deliverables_booking_fk",
      columns: [t.clientId, t.bookingId],
      foreignColumns: [creatorBookings.clientId, creatorBookings.id],
    }),
    check("creator_deliverables_kind", oneOf(t.kind, DELIVERABLE_KINDS)),
    check("creator_deliverables_status", oneOf(t.status, DELIVERABLE_STATUSES)),
    check(
      "creator_deliverables_delivered",
      sql.raw(`"status" = 'due' or "asset_ref" is not null or "post_url" is not null`),
    ),
    check(
      "creator_deliverables_approved",
      sql.raw(
        `("status" in ('approved', 'posted')) = ("approved_by" is not null) and ("approved_by" is null) = ("approved_at" is null)`,
      ),
    ),
    check(
      "creator_deliverables_posted",
      sql.raw(`("status" = 'posted') = ("posted_on" is not null) and ("status" <> 'posted' or "post_url" is not null)`),
    ),
    check("creator_deliverables_feedback", sql.raw(`("status" = 'changes_requested') = ("feedback" is not null)`)),
    check("creator_deliverables_feedback_length", chars(t.feedback, LIMITS.creatorFeedbackChars)),
    check(
      "creator_deliverables_post_url",
      sql.raw(`"post_url" ~ '^https?://' and octet_length("post_url") <= ${LIMITS.externalTextBytes}`),
    ),
    check("creator_deliverables_asset_ref", matches(t.assetRef, ASSET_KEY_PATTERN)),
    check("creator_deliverables_rights_kind", oneOf(t.rightsKind, USAGE_RIGHTS)),
    check(
      "creator_deliverables_rights",
      sql.raw(
        `("rights_kind" = 'none' and "rights_starts_on" is null and "rights_ends_on" is null and "rights_proof" is null) or ("rights_kind" <> 'none' and "rights_starts_on" is not null and "rights_proof" is not null and ("rights_ends_on" is null or "rights_starts_on" <= "rights_ends_on"))`,
      ),
    ),
    check("creator_deliverables_rights_proof_length", chars(t.rightsProof, LIMITS.creatorRightsProofChars)),
  ],
);

export const creatorAdAssets = core.table(
  "creator_ad_assets",
  {
    clientId: text("client_id").notNull(),
    assetId: uuid("asset_id").notNull(),
    deliverableId: uuid("deliverable_id").notNull(),
  },
  (t) => [
    primaryKey({ name: "creator_ad_assets_pk", columns: [t.clientId, t.assetId] }),
    index("creator_ad_assets_deliverable").on(t.clientId, t.deliverableId),
    foreignKey({
      name: "creator_ad_assets_asset_fk",
      columns: [t.clientId, t.assetId],
      foreignColumns: [adAssets.clientId, adAssets.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "creator_ad_assets_deliverable_fk",
      columns: [t.clientId, t.deliverableId],
      foreignColumns: [creatorDeliverables.clientId, creatorDeliverables.id],
    }),
  ],
);

import {
  AD_ASSET_KINDS,
  AD_ASSET_ORIGINS,
  AD_COPY_STATES,
  AD_DRAFT_STATUSES,
  AD_ITEM_STATUSES,
  AD_PLACEMENTS,
  ACTION_EVENT_TYPES,
  ACTION_STATUSES,
  ASSET_KEY_PATTERN,
  BUSINESS_MODELS,
  CHECK_KEYS,
  CLIENT_SLUG_PATTERN,
  COMPETITOR_AD_FORMATS,
  COMPETITOR_AD_PLATFORMS,
  COMPETITOR_AD_SOURCES,
  COMPETITOR_AD_STATUSES,
  COMPETITOR_SOURCES,
  CONFIDENCES,
  CONNECTION_KINDS,
  CONNECTION_STATES,
  CONVERSION_EVENTS,
  DEFAULT_BUSINESS_MODEL,
  DEFAULT_CURRENCY,
  DEFAULT_SKILL_DAILY_CAP_PAISE,
  DEFAULT_TIMEZONE,
  DIRECT_AUTHS,
  DIRECT_SOURCES,
  FB_PAGE_ID_PATTERN,
  GOAL_METRICS,
  IG_HANDLE_PATTERN,
  IMPACT_KINDS,
  LIMITS,
  FINDING_AREAS,
  FINDING_SEVERITIES,
  LOGO_TYPES,
  OPEN_ACTION_STATUSES,
  PAGE_AUDIT_STATUSES,
  PAGE_TEST_DECISIONS,
  PAGE_TEST_DESIGNS,
  PLAN_STATUSES,
  PRIORITIES,
  PULL_STATES,
  OPEN_SKILL_RUN_STATUSES,
  RUN_STATUSES,
  META_REF_PATTERN,
  MEDIA_GENERATOR_KINDS,
  SKILL_KEY_PATTERN,
  SKILL_RUN_STATUSES,
  USER_ROLES,
  type AdBrief,
  type CompetitorAdTags,
  type CopyVariants,
  type DirectSettings,
  type PageReport,
  type PreScore,
  type SkillInputs,
  type SkillInputValues,
  type SkillReport,
  type SourceTest,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { literal, maxBytes, oneOf } from "./sql-checks.ts";
import { SEALED_PREFIX } from "./sealing.ts";

export const core = pgSchema("core");

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const clients = core.table(
  "clients",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    currency: text("currency").notNull().default(DEFAULT_CURRENCY),
    timezone: text("timezone").notNull().default(DEFAULT_TIMEZONE),
    businessModel: text("business_model", { enum: BUSINESS_MODELS }).notNull().default(DEFAULT_BUSINESS_MODEL),
    active: boolean("active").notNull().default(true),
    skillDailyCapPaise: bigint("skill_daily_cap_paise", { mode: "number" })
      .notNull()
      .default(DEFAULT_SKILL_DAILY_CAP_PAISE),
    createdAt: createdAt(),
  },
  (t) => [
    check("clients_skill_cap_nonnegative", sql.raw(`"skill_daily_cap_paise" >= 0`)),
    check("clients_id_slug", sql.raw(`"${t.id.name}" ~ ${literal(CLIENT_SLUG_PATTERN.source)}`)),
    check("clients_business_model", oneOf(t.businessModel, BUSINESS_MODELS)),
    check("clients_currency_inr", oneOf(t.currency, [DEFAULT_CURRENCY])),
    check("clients_name_length", sql.raw(`char_length("${t.name.name}") between 1 and ${LIMITS.clientNameChars}`)),
  ],
);

export const users = core.table(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull().unique(),
    name: text("name").notNull(),
    role: text("role", { enum: USER_ROLES }).notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [
    check("users_role", oneOf(t.role, USER_ROLES)),
    check("users_email_bytes", maxBytes(t.email, LIMITS.emailBytes)),
    check("users_email_lower", sql.raw(`"${t.email.name}" = lower("${t.email.name}")`)),
  ],
);

export const connections = core.table(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    kind: text("kind", { enum: CONNECTION_KINDS }).notNull(),
    externalRef: text("external_ref").notNull(),
    method: text("method").notNull(),
    scopes: text("scopes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    secretRef: text("secret_ref"),
    state: text("state", { enum: CONNECTION_STATES }).notNull().default("off"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    check("connections_kind", oneOf(t.kind, CONNECTION_KINDS)),
    check("connections_state", oneOf(t.state, CONNECTION_STATES)),
    unique("connections_client_kind_ref").on(t.clientId, t.kind, t.externalRef),
    unique("connections_client_id").on(t.clientId, t.id),
  ],
);

export const checks = core.table(
  "checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    checkKey: text("check_key", { enum: CHECK_KEYS }).notNull(),
    enabled: boolean("enabled").notNull().default(true),
    scheduleCron: text("schedule_cron").notNull(),
    thresholds: jsonb("thresholds").$type<Record<string, number>>().notNull().default({}),
    tokenBudget: integer("token_budget").notNull(),
  },
  (t) => [
    unique("checks_client_check").on(t.clientId, t.checkKey),
    check("checks_check_key", oneOf(t.checkKey, CHECK_KEYS)),
    check("checks_token_budget", sql.raw(`"${t.tokenBudget.name}" > 0`)),
    check("checks_thresholds_object", sql.raw(`jsonb_typeof("${t.thresholds.name}") = 'object'`)),
  ],
);

export const agentRuns = core.table(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    checkKey: text("check_key", { enum: CHECK_KEYS }).notNull(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status", { enum: RUN_STATUSES }).notNull().default("running"),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    costUsdMicros: bigint("cost_usd_micros", { mode: "number" }).notNull().default(0),
    actionsRaised: integer("actions_raised").notNull().default(0),
    error: text("error"),
    transcriptRef: text("transcript_ref"),
    summary: text("summary"),
  },
  (t) => [
    unique("agent_runs_client_id").on(t.clientId, t.id),
    foreignKey({
      name: "agent_runs_check_fk",
      columns: [t.clientId, t.checkKey],
      foreignColumns: [checks.clientId, checks.checkKey],
    }),
    index("agent_runs_client_check_started").on(t.clientId, t.checkKey, t.startedAt.desc()),
    check("agent_runs_status", oneOf(t.status, RUN_STATUSES)),
    check("agent_runs_finished_when_done", sql.raw(`("status" = 'running') = ("finished_at" is null)`)),
    check("agent_runs_summary_length", sql.raw(`char_length("summary") <= ${LIMITS.runSummaryChars}`)),
    check(
      "agent_runs_counts",
      sql.raw(`"tokens_in" >= 0 and "tokens_out" >= 0 and "cost_usd_micros" >= 0 and "actions_raised" >= 0`),
    ),
  ],
);

export const skills = core.table(
  "skills",
  {
    skillKey: text("skill_key").primaryKey(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    checkKey: text("check_key", { enum: CHECK_KEYS }).notNull(),
    inputsSchema: jsonb("inputs_schema").$type<SkillInputs>().notNull(),
    enabled: boolean("enabled").notNull().default(true),
    tokenBudget: integer("token_budget").notNull(),
    version: integer("version").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("skills_key", sql.raw(`"${t.skillKey.name}" ~ ${literal(SKILL_KEY_PATTERN.source)}`)),
    check("skills_check_key", oneOf(t.checkKey, CHECK_KEYS)),
    check("skills_title_length", sql.raw(`char_length("title") between 1 and ${LIMITS.skillTitleChars}`)),
    check(
      "skills_description_length",
      sql.raw(`char_length("description") between 1 and ${LIMITS.skillDescriptionChars}`),
    ),
    check("skills_token_budget", sql.raw(`"token_budget" > 0`)),
    check("skills_version", sql.raw(`"version" > 0`)),
    check("skills_inputs_object", sql.raw(`jsonb_typeof("inputs_schema") = 'object'`)),
  ],
);

export const skillRuns = core.table(
  "skill_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    skillKey: text("skill_key")
      .notNull()
      .references(() => skills.skillKey),
    inputs: jsonb("inputs").$type<SkillInputValues>().notNull(),
    startedBy: uuid("started_by")
      .notNull()
      .references(() => users.id),
    status: text("status", { enum: SKILL_RUN_STATUSES }).notNull().default("queued"),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    tokensIn: integer("tokens_in").notNull().default(0),
    tokensOut: integer("tokens_out").notNull().default(0),
    costUsdMicros: bigint("cost_usd_micros", { mode: "number" }).notNull().default(0),
    report: jsonb("report").$type<SkillReport>(),
    reportMd: text("report_md"),
    error: text("error"),
  },
  (t) => [
    unique("skill_runs_client_id").on(t.clientId, t.id),
    index("skill_runs_client_started").on(t.clientId, t.startedAt.desc()),
    index("skill_runs_client_skill_started").on(t.clientId, t.skillKey, t.startedAt.desc()),
    uniqueIndex("skill_runs_one_open").on(t.clientId, t.skillKey).where(oneOf(t.status, OPEN_SKILL_RUN_STATUSES)),
    check("skill_runs_status", oneOf(t.status, SKILL_RUN_STATUSES)),
    check("skill_runs_finished_when_done", sql.raw(`("status" in ('queued', 'running')) = ("finished_at" is null)`)),
    check("skill_runs_counts", sql.raw(`"tokens_in" >= 0 and "tokens_out" >= 0 and "cost_usd_micros" >= 0`)),
    check("skill_runs_inputs_object", sql.raw(`jsonb_typeof("inputs") = 'object'`)),
    check("skill_runs_error_length", sql.raw(`char_length("error") <= ${LIMITS.externalTextBytes}`)),
  ],
);

export const actions = core.table(
  "actions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    checkKey: text("check_key", { enum: CHECK_KEYS }).notNull(),
    runId: uuid("run_id"),
    skillRunId: uuid("skill_run_id"),
    title: text("title").notNull(),
    priority: text("priority", { enum: PRIORITIES }).notNull(),
    estImpactPaiseMonth: bigint("est_impact_paise_month", { mode: "number" }),
    impactKind: text("impact_kind", { enum: IMPACT_KINDS }).notNull(),
    confidence: text("confidence", { enum: CONFIDENCES }).notNull(),
    finding: text("finding").notNull(),
    evidence: jsonb("evidence").notNull(),
    reasoning: jsonb("reasoning").notNull(),
    proposal: jsonb("proposal").notNull(),
    measurement: jsonb("measurement").notNull(),
    fingerprint: text("fingerprint").notNull(),
    status: text("status", { enum: ACTION_STATUSES }).notNull().default("to_review"),
    ownerId: uuid("owner_id").references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("actions_client_id").on(t.clientId, t.id),
    foreignKey({
      name: "actions_check_fk",
      columns: [t.clientId, t.checkKey],
      foreignColumns: [checks.clientId, checks.checkKey],
    }),
    foreignKey({
      name: "actions_run_fk",
      columns: [t.clientId, t.runId],
      foreignColumns: [agentRuns.clientId, agentRuns.id],
    }),
    foreignKey({
      name: "actions_skill_run_fk",
      columns: [t.clientId, t.skillRunId],
      foreignColumns: [skillRuns.clientId, skillRuns.id],
    }),
    check("actions_one_raiser", sql.raw(`"run_id" is null or "skill_run_id" is null`)),
    index("actions_client_skill_run").on(t.clientId, t.skillRunId),
    index("actions_client_status_created").on(t.clientId, t.status, t.createdAt.desc()),
    uniqueIndex("actions_open_fingerprint").on(t.clientId, t.fingerprint).where(oneOf(t.status, OPEN_ACTION_STATUSES)),
    check("actions_status", oneOf(t.status, ACTION_STATUSES)),
    check("actions_priority", oneOf(t.priority, PRIORITIES)),
    check("actions_impact_kind", oneOf(t.impactKind, IMPACT_KINDS)),
    check("actions_confidence", oneOf(t.confidence, CONFIDENCES)),
    check("actions_fingerprint_bytes", maxBytes(t.fingerprint, LIMITS.actionFingerprintBytes)),
    check(
      "actions_est_impact_nonnegative",
      sql.raw(`"est_impact_paise_month" is null or "est_impact_paise_month" >= 0`),
    ),
    check(
      "actions_json_shapes",
      sql.raw(
        `jsonb_typeof("evidence") = 'array' and jsonb_typeof("reasoning") = 'array' and jsonb_typeof("proposal") = 'object' and jsonb_typeof("measurement") = 'object'`,
      ),
    ),
  ],
);

export const actionEvents = core.table(
  "action_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    actionId: uuid("action_id").notNull(),
    type: text("type", { enum: ACTION_EVENT_TYPES }).notNull(),
    actor: text("actor").notNull(),
    payload: jsonb("payload").notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "action_events_action_fk",
      columns: [t.clientId, t.actionId],
      foreignColumns: [actions.clientId, actions.id],
    }),
    index("action_events_action_at").on(t.actionId, t.at),
    check("action_events_type", oneOf(t.type, ACTION_EVENT_TYPES)),
  ],
);

export const auditLog = core.table(
  "audit_log",
  {
    id: bigint("id", { mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    actor: text("actor").notNull(),
    verb: text("verb").notNull(),
    target: text("target").notNull(),
    payload: jsonb("payload").notNull().default({}),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_at").on(t.at.desc())],
);

export const cleanMigrations = core.table(
  "clean_migrations",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    tag: text("tag").notNull(),
    appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ name: "clean_migrations_pk", columns: [t.clientId, t.tag] })],
);

export const rawReads = core.table(
  "raw_reads",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    stream: text("stream").notNull(),
    readToAt: timestamp("read_to_at", { withTimezone: true, mode: "string" }).notNull(),
    readToId: text("read_to_id").notNull(),
    rowsRead: bigint("rows_read", { mode: "number" }).notNull(),
    readFromStartAt: timestamp("read_from_start_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ name: "raw_reads_pk", columns: [t.clientId, t.stream] })],
);

export const SECRET_NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export const secrets = core.table(
  "secrets",
  {
    name: text("name").primaryKey(),
    sealed: text("sealed").notNull(),
    setBy: text("set_by").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    check(
      "secrets_name",
      sql.raw(
        `"${t.name.name}" ~ ${literal(SECRET_NAME_PATTERN.source)} and char_length("${t.name.name}") <= ${LIMITS.secretNameChars}`,
      ),
    ),
    check("secrets_sealed", sql.raw(`starts_with("${t.sealed.name}", ${literal(SEALED_PREFIX)})`)),
  ],
);

export const directSources = core.table(
  "direct_sources",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    source: text("source", { enum: DIRECT_SOURCES }).notNull(),
    connectionId: uuid("connection_id").notNull(),
    auth: text("auth", { enum: DIRECT_AUTHS }).notNull(),
    settings: jsonb("settings").$type<DirectSettings>().notNull(),
    credentialsSetAt: timestamp("credentials_set_at", { withTimezone: true }).notNull().defaultNow(),
    test: jsonb("test").$type<SourceTest>(),
    testedAt: timestamp("tested_at", { withTimezone: true }),
    pullState: text("pull_state", { enum: PULL_STATES }).notNull().default("waiting"),
    pullNote: text("pull_note"),
    runId: uuid("run_id"),
    pulledAt: timestamp("pulled_at", { withTimezone: true }),
    progressAt: timestamp("progress_at", { withTimezone: true }),
    leaseHolder: text("lease_holder"),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ name: "direct_sources_pk", columns: [t.clientId, t.source] }),
    foreignKey({
      name: "direct_sources_connection_fk",
      columns: [t.clientId, t.connectionId],
      foreignColumns: [connections.clientId, connections.id],
    }),
    check("direct_sources_source", oneOf(t.source, DIRECT_SOURCES)),
    check("direct_sources_auth", oneOf(t.auth, DIRECT_AUTHS)),
    check("direct_sources_pull_state", oneOf(t.pullState, PULL_STATES)),
    check("direct_sources_settings_object", sql.raw(`jsonb_typeof("settings") = 'object'`)),
    check("direct_sources_tested", sql.raw(`("test" is null) = ("tested_at" is null)`)),
    check("direct_sources_lease", sql.raw(`("lease_holder" is null) = ("lease_until" is null)`)),
    check("direct_sources_note_bytes", maxBytes(t.pullNote, LIMITS.externalTextBytes)),
  ],
);

export const leadFormSync = core.table(
  "lead_form_sync",
  {
    clientId: text("client_id")
      .primaryKey()
      .references(() => clients.id),
    enabledBy: text("enabled_by").notNull(),
    enabledAt: timestamp("enabled_at", { withTimezone: true }).notNull(),
    metaReadAt: timestamp("meta_read_at", { withTimezone: true }),
    googleReadAt: timestamp("google_read_at", { withTimezone: true }),
    note: text("note"),
  },
  (t) => [
    check("lead_form_sync_actor_bytes", maxBytes(t.enabledBy, LIMITS.emailBytes)),
    check("lead_form_sync_note_bytes", maxBytes(t.note, LIMITS.externalTextBytes)),
  ],
);

export const sourceCursors = core.table(
  "source_cursors",
  {
    clientId: text("client_id").notNull(),
    source: text("source", { enum: DIRECT_SOURCES }).notNull(),
    stream: text("stream").notNull(),
    state: jsonb("state").notNull(),
    records: bigint("records", { mode: "number" }).notNull().default(0),
    runId: uuid("run_id").notNull(),
    done: boolean("done").notNull(),
    savedAt: timestamp("saved_at", { withTimezone: true }).notNull(),
  },
  (t) => [
    primaryKey({ name: "source_cursors_pk", columns: [t.clientId, t.source, t.stream] }),
    foreignKey({
      name: "source_cursors_source_fk",
      columns: [t.clientId, t.source],
      foreignColumns: [directSources.clientId, directSources.source],
    }).onDelete("cascade"),
    check("source_cursors_state_object", sql.raw(`jsonb_typeof("state") = 'object'`)),
  ],
);

export const competitors = core.table(
  "competitors",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    name: text("name").notNull(),
    fbPageId: text("fb_page_id"),
    igHandle: text("ig_handle"),
    website: text("website"),
    source: text("source", { enum: COMPETITOR_SOURCES }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("competitors_client_id").on(t.clientId, t.id),
    unique("competitors_client_name").on(t.clientId, t.name),
    check("competitors_source", oneOf(t.source, COMPETITOR_SOURCES)),
    check("competitors_name_length", sql.raw(`char_length("name") between 1 and ${LIMITS.competitorNameChars}`)),
    check("competitors_fb_page_id", sql.raw(`"fb_page_id" ~ ${literal(FB_PAGE_ID_PATTERN.source)}`)),
    check("competitors_ig_handle", sql.raw(`"ig_handle" ~ ${literal(IG_HANDLE_PATTERN.source)}`)),
    check("competitors_website_bytes", maxBytes(t.website, LIMITS.externalTextBytes)),
  ],
);

export const competitorAds = core.table(
  "competitor_ads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    competitorId: uuid("competitor_id").notNull(),
    source: text("source", { enum: COMPETITOR_AD_SOURCES }).notNull(),
    externalRef: text("external_ref"),
    platform: text("platform", { enum: COMPETITOR_AD_PLATFORMS }).notNull(),
    format: text("format", { enum: COMPETITOR_AD_FORMATS }),
    firstSeen: date("first_seen", { mode: "string" }).notNull(),
    startDate: date("start_date", { mode: "string" }),
    lastSeenActive: date("last_seen_active", { mode: "string" }),
    status: text("status", { enum: COMPETITOR_AD_STATUSES }).notNull().default("unknown"),
    copyText: text("copy_text"),
    assetRef: text("asset_ref"),
    landingUrl: text("landing_url"),
    tags: jsonb("tags").$type<CompetitorAdTags>().notNull(),
    taggedAt: timestamp("tagged_at", { withTimezone: true }),
    capturedBy: text("captured_by").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("competitor_ads_client_id").on(t.clientId, t.id),
    foreignKey({
      name: "competitor_ads_competitor_fk",
      columns: [t.clientId, t.competitorId],
      foreignColumns: [competitors.clientId, competitors.id],
    }),
    uniqueIndex("competitor_ads_source_ref")
      .on(t.clientId, t.source, t.externalRef)
      .where(sql.raw(`"external_ref" is not null`)),
    index("competitor_ads_client_competitor").on(t.clientId, t.competitorId, t.startDate.desc()),
    check("competitor_ads_source", oneOf(t.source, COMPETITOR_AD_SOURCES)),
    check("competitor_ads_platform", oneOf(t.platform, COMPETITOR_AD_PLATFORMS)),
    check("competitor_ads_format", oneOf(t.format, COMPETITOR_AD_FORMATS)),
    check("competitor_ads_status", oneOf(t.status, COMPETITOR_AD_STATUSES)),
    check("competitor_ads_external_ref_bytes", maxBytes(t.externalRef, LIMITS.externalTextBytes)),
    check("competitor_ads_ref_when_pulled", sql.raw(`"source" = 'manual' or "external_ref" is not null`)),
    check("competitor_ads_start_when_manual", sql.raw(`"source" <> 'manual' or "start_date" is not null`)),
    check(
      "competitor_ads_dates",
      sql.raw(`"start_date" is null or "last_seen_active" is null or "start_date" <= "last_seen_active"`),
    ),
    check("competitor_ads_copy_bytes", maxBytes(t.copyText, LIMITS.competitorAdCopyBytes)),
    check("competitor_ads_asset_ref", sql.raw(`"asset_ref" ~ ${literal(ASSET_KEY_PATTERN.source)}`)),
    check("competitor_ads_landing_url_bytes", maxBytes(t.landingUrl, LIMITS.externalTextBytes)),
    check("competitor_ads_tags_object", sql.raw(`jsonb_typeof("tags") = 'object'`)),
  ],
);

export const competitorAdChecks = core.table(
  "competitor_ad_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    competitorAdId: uuid("competitor_ad_id").notNull(),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
    status: text("status", { enum: COMPETITOR_AD_STATUSES }).notNull(),
    source: text("source", { enum: COMPETITOR_AD_SOURCES }).notNull(),
    checkedBy: text("checked_by"),
  },
  (t) => [
    foreignKey({
      name: "competitor_ad_checks_ad_fk",
      columns: [t.clientId, t.competitorAdId],
      foreignColumns: [competitorAds.clientId, competitorAds.id],
    }),
    index("competitor_ad_checks_ad_checked").on(t.competitorAdId, t.checkedAt.desc()),
    check("competitor_ad_checks_status", oneOf(t.status, COMPETITOR_AD_STATUSES)),
    check("competitor_ad_checks_source", oneOf(t.source, COMPETITOR_AD_SOURCES)),
    check("competitor_ad_checks_checker", sql.raw(`("source" = 'manual') = ("checked_by" is not null)`)),
  ],
);

export const adDrafts = core.table(
  "ad_drafts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    briefActionId: uuid("brief_action_id"),
    launchActionId: uuid("launch_action_id"),
    brief: jsonb("brief").$type<AdBrief>().notNull(),
    campaignRef: text("campaign_ref").notNull(),
    adSetRef: text("ad_set_ref").notNull(),
    placement: text("placement", { enum: AD_PLACEMENTS }).notNull().default("automatic"),
    status: text("status", { enum: AD_DRAFT_STATUSES }).notNull().default("draft"),
    copyState: text("copy_state", { enum: AD_COPY_STATES }).notNull().default("none"),
    copyVariants: jsonb("copy_variants").$type<CopyVariants>(),
    copyError: text("copy_error"),
    visualRequestId: uuid("visual_request_id"),
    visualRequestedAt: timestamp("visual_requested_at", { withTimezone: true }),
    visualError: text("visual_error"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("ad_drafts_client_id").on(t.clientId, t.id),
    foreignKey({
      name: "ad_drafts_brief_action_fk",
      columns: [t.clientId, t.briefActionId],
      foreignColumns: [actions.clientId, actions.id],
    }),
    foreignKey({
      name: "ad_drafts_launch_action_fk",
      columns: [t.clientId, t.launchActionId],
      foreignColumns: [actions.clientId, actions.id],
    }),
    check("ad_drafts_launch_action", sql.raw(`"status" = 'draft' or "launch_action_id" is not null`)),
    index("ad_drafts_client_updated").on(t.clientId, t.updatedAt.desc()),
    check("ad_drafts_status", oneOf(t.status, AD_DRAFT_STATUSES)),
    check("ad_drafts_placement", oneOf(t.placement, AD_PLACEMENTS)),
    check("ad_drafts_copy_state", oneOf(t.copyState, AD_COPY_STATES)),
    check("ad_drafts_campaign_ref", sql.raw(`"campaign_ref" ~ ${literal(META_REF_PATTERN.source)}`)),
    check("ad_drafts_ad_set_ref", sql.raw(`"ad_set_ref" ~ ${literal(META_REF_PATTERN.source)}`)),
    check("ad_drafts_brief_object", sql.raw(`jsonb_typeof("brief") = 'object'`)),
    check("ad_drafts_copy_ready", sql.raw(`"copy_state" <> 'ready' or "copy_variants" is not null`)),
    check("ad_drafts_copy_error", sql.raw(`("copy_state" = 'failed') = ("copy_error" is not null)`)),
    check("ad_drafts_visual_request", sql.raw(`("visual_request_id" is null) = ("visual_requested_at" is null)`)),
    check("ad_drafts_visual_error", sql.raw(`"visual_error" is null or "visual_request_id" is null`)),
    check("ad_drafts_visual_error_bytes", maxBytes(t.visualError, LIMITS.externalTextBytes)),
    check("ad_drafts_copy_error_bytes", maxBytes(t.copyError, LIMITS.externalTextBytes)),
  ],
);

export const adAssets = core.table(
  "ad_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    draftId: uuid("draft_id").notNull(),
    kind: text("kind", { enum: AD_ASSET_KINDS }).notNull(),
    storageRef: text("storage_ref").notNull(),
    origin: text("origin", { enum: AD_ASSET_ORIGINS }).notNull(),
    generatorKind: text("generator_kind", { enum: MEDIA_GENERATOR_KINDS }),
    model: text("model"),
    prompt: text("prompt"),
    costPaise: bigint("cost_paise", { mode: "number" }).notNull().default(0),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    acceptedBy: uuid("accepted_by").references(() => users.id),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    discardedAt: timestamp("discarded_at", { withTimezone: true }),
    fileName: text("file_name"),
    coverRef: text("cover_ref"),
    platformVideoId: text("platform_video_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ad_assets_client_id").on(t.clientId, t.id),
    unique("ad_assets_storage_ref").on(t.storageRef),
    foreignKey({
      name: "ad_assets_draft_fk",
      columns: [t.clientId, t.draftId],
      foreignColumns: [adDrafts.clientId, adDrafts.id],
    }),
    index("ad_assets_client_generated").on(t.clientId, t.createdAt).where(sql.raw(`"origin" = 'generated'`)),
    index("ad_assets_draft").on(t.draftId, t.createdAt),
    check("ad_assets_kind", oneOf(t.kind, AD_ASSET_KINDS)),
    check("ad_assets_origin", oneOf(t.origin, AD_ASSET_ORIGINS)),
    check("ad_assets_storage_ref_key", sql.raw(`"storage_ref" ~ ${literal(ASSET_KEY_PATTERN.source)}`)),
    check(
      "ad_assets_origin_fields",
      sql.raw(
        `("origin" = 'upload' and "generator_kind" is null and "prompt" is null and "cost_paise" = 0) or ("origin" = 'generated' and "generator_kind" in ('mcp', 'api', 'runway') and "model" is not null and "prompt" is not null and "cost_paise" >= 0)`,
      ),
    ),
    check("ad_assets_accepted", sql.raw(`("accepted_by" is null) = ("accepted_at" is null)`)),
    check("ad_assets_accepted_or_discarded", sql.raw(`"accepted_at" is null or "discarded_at" is null`)),
    check("ad_assets_file_name_length", sql.raw(`char_length("file_name") between 1 and ${LIMITS.adFileNameChars}`)),
    check("ad_assets_cover_ref", sql.raw(`"cover_ref" ~ ${literal(ASSET_KEY_PATTERN.source)}`)),
    check(
      "ad_assets_video_fields",
      sql.raw(`"kind" = 'video' or ("cover_ref" is null and "platform_video_id" is null)`),
    ),
    check("ad_assets_platform_video_id", maxBytes(t.platformVideoId, LIMITS.externalIdBytes)),
    check("ad_assets_prompt_length", sql.raw(`char_length("prompt") <= ${LIMITS.adPromptChars}`)),
    check("ad_assets_model_length", sql.raw(`char_length("model") <= ${LIMITS.actionRefChars}`)),
  ],
);

export const adDraftItems = core.table(
  "ad_draft_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    draftId: uuid("draft_id").notNull(),
    clientId: text("client_id").notNull(),
    assetId: uuid("asset_id").notNull(),
    campaignRef: text("campaign_ref").notNull(),
    adSetRef: text("ad_set_ref").notNull(),
    adSetName: text("ad_set_name"),
    primaryText: text("primary_text").notNull(),
    headline: text("headline").notNull(),
    description: text("description").notNull(),
    url: text("url").notNull(),
    utm: text("utm").notNull(),
    score: smallint("score"),
    scoreBasis: jsonb("score_basis").$type<PreScore>().notNull(),
    critique: text("critique"),
    adStatus: text("ad_status", { enum: AD_ITEM_STATUSES }).notNull().default("paused"),
    platformAdId: text("platform_ad_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("ad_draft_items_client_id").on(t.clientId, t.id),
    foreignKey({
      name: "ad_draft_items_draft_fk",
      columns: [t.clientId, t.draftId],
      foreignColumns: [adDrafts.clientId, adDrafts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "ad_draft_items_asset_fk",
      columns: [t.clientId, t.assetId],
      foreignColumns: [adAssets.clientId, adAssets.id],
    }),
    index("ad_draft_items_draft").on(t.draftId, t.createdAt),
    check("ad_draft_items_campaign_ref", sql.raw(`"campaign_ref" ~ ${literal(META_REF_PATTERN.source)}`)),
    check("ad_draft_items_ad_set_ref", sql.raw(`"ad_set_ref" ~ ${literal(META_REF_PATTERN.source)}`)),
    check("ad_draft_items_ad_set_name", sql.raw(`char_length("ad_set_name") between 1 and ${LIMITS.adSetNameChars}`)),
    check("ad_draft_items_ad_status", oneOf(t.adStatus, AD_ITEM_STATUSES)),
    check("ad_draft_items_score", sql.raw(`"score" is null or "score" between 0 and 100`)),
    check(
      "ad_draft_items_score_basis",
      sql.raw(`("score" is null) = (("score_basis" ->> 'kind') = 'not_enough_history')`),
    ),
    check(
      "ad_draft_items_copy_length",
      sql.raw(
        `char_length("primary_text") between 1 and ${LIMITS.adPrimaryTextChars} and char_length("headline") between 1 and ${LIMITS.adHeadlineChars} and char_length("description") between 1 and ${LIMITS.adDescriptionChars}`,
      ),
    ),
    check("ad_draft_items_url", sql.raw(`"url" ~ '^https?://' and octet_length("url") <= ${LIMITS.externalTextBytes}`)),
    check("ad_draft_items_utm_bytes", maxBytes(t.utm, LIMITS.externalTextBytes)),
    check("ad_draft_items_critique_bytes", maxBytes(t.critique, LIMITS.externalTextBytes)),
    check("ad_draft_items_platform_ad_id", maxBytes(t.platformAdId, LIMITS.externalIdBytes)),
  ],
);

export const mediaGenerator = core.table(
  "media_generator",
  {
    id: smallint("id").primaryKey().default(1),
    kind: text("kind", { enum: MEDIA_GENERATOR_KINDS }).notNull().default("none"),
    endpoint: text("endpoint"),
    tool: text("tool"),
    model: text("model"),
    seconds: smallint("seconds"),
    secretRef: text("secret_ref"),
    monthlyCountCap: integer("monthly_count_cap").notNull().default(0),
    monthlyPaiseCap: bigint("monthly_paise_cap", { mode: "number" }).notNull().default(0),
    costPerGenerationPaise: bigint("cost_per_generation_paise", { mode: "number" }).notNull().default(0),
    enabled: boolean("enabled").notNull().default(false),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("media_generator_single", sql.raw(`"id" = 1`)),
    check("media_generator_kind", oneOf(t.kind, MEDIA_GENERATOR_KINDS)),
    check(
      "media_generator_connected",
      sql.raw(
        `"kind" = 'none' or ("endpoint" is not null and "model" is not null and "secret_ref" is not null and ("kind" <> 'mcp' or "tool" is not null) and ("kind" = 'runway') = ("seconds" is not null))`,
      ),
    ),
    check(
      "media_generator_caps",
      sql.raw(`"monthly_count_cap" >= 0 and "monthly_paise_cap" >= 0 and "cost_per_generation_paise" >= 0`),
    ),
  ],
);

export const goals = core.table(
  "goals",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    month: date("month").notNull(),
    metric: text("metric", { enum: GOAL_METRICS }).notNull(),
    value: bigint("value", { mode: "number" }).notNull(),
    setBy: uuid("set_by")
      .notNull()
      .references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "goals_pk", columns: [t.clientId, t.month, t.metric] }),
    check("goals_metric", oneOf(t.metric, GOAL_METRICS)),
    check("goals_value_positive", sql.raw(`"value" > 0`)),
    check("goals_month_first_day", sql.raw(`extract(day from "month") = 1`)),
  ],
);

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const agencyProfile = core.table(
  "agency_profile",
  {
    id: integer("id").primaryKey().default(1),
    name: text("name").notNull(),
    contact: text("contact").notNull().default(""),
    logo: bytea("logo"),
    logoType: text("logo_type", { enum: LOGO_TYPES }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("agency_profile_single", sql.raw(`"id" = 1`)),
    check("agency_profile_logo_type", oneOf(t.logoType, LOGO_TYPES)),
    check("agency_profile_logo_whole", sql.raw(`("logo" is null) = ("logo_type" is null)`)),
    check("agency_profile_logo_bytes", maxBytes(t.logo, LIMITS.agencyLogoBytes)),
  ],
);

export const clientReports = core.table(
  "client_reports",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    month: date("month").notNull(),
    summary: text("summary").notNull(),
    hidden: uuid("hidden").array().notNull().default([]),
    snapshot: jsonb("snapshot").notNull(),
    changedBy: uuid("changed_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: "client_reports_pk", columns: [t.clientId, t.month] }),
    check("client_reports_month_first_day", sql.raw(`extract(day from "month") = 1`)),
  ],
);

export const planItems = core.table(
  "plan_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    actionId: uuid("action_id"),
    title: text("title"),
    status: text("status", { enum: PLAN_STATUSES }),
    outcome: text("outcome"),
    why: text("why"),
    metric: text("metric", { enum: GOAL_METRICS }),
    dueOn: date("due_on").notNull(),
    doneOn: date("done_on"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "plan_items_action_fk",
      columns: [t.clientId, t.actionId],
      foreignColumns: [actions.clientId, actions.id],
    }),
    unique("plan_items_client_action").on(t.clientId, t.actionId),
    index("plan_items_client_due").on(t.clientId, t.dueOn),
    check("plan_items_status", oneOf(t.status, PLAN_STATUSES)),
    check("plan_items_metric", oneOf(t.metric, GOAL_METRICS)),
    check(
      "plan_items_action_or_work",
      sql.raw(
        `("action_id" is not null and "title" is null and "status" is null and "outcome" is null) or ("action_id" is null and "title" is not null and "status" is not null)`,
      ),
    ),
    check("plan_items_title_length", sql.raw(`char_length("title") between 1 and ${LIMITS.actionTitleChars}`)),
    check(
      "plan_items_text_length",
      sql.raw(
        `(char_length("why") <= ${LIMITS.planTextChars}) is not false and (char_length("outcome") <= ${LIMITS.planTextChars}) is not false`,
      ),
    ),
  ],
);

export const pageTests = core.table(
  "page_tests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    hypothesis: text("hypothesis").notNull(),
    change: text("change").notNull(),
    page: text("page").notNull(),
    variantPage: text("variant_page"),
    goal: text("goal", { enum: CONVERSION_EVENTS }).notNull(),
    design: text("design", { enum: PAGE_TEST_DESIGNS }).notNull(),
    startsOn: date("starts_on", { mode: "string" }).notNull(),
    endsOn: date("ends_on", { mode: "string" }).notNull(),
    liftPercent: integer("lift_percent").notNull(),
    resultSource: text("result_source"),
    controlSessions: integer("control_sessions"),
    controlConversions: integer("control_conversions"),
    variantSessions: integer("variant_sessions"),
    variantConversions: integer("variant_conversions"),
    decision: text("decision", { enum: PAGE_TEST_DECISIONS }),
    decisionNote: text("decision_note"),
    decidedBy: uuid("decided_by").references(() => users.id),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [
    unique("page_tests_client_id").on(t.clientId, t.id),
    index("page_tests_client_starts").on(t.clientId, t.startsOn.desc()),
    check("page_tests_goal", oneOf(t.goal, CONVERSION_EVENTS)),
    check("page_tests_design", oneOf(t.design, PAGE_TEST_DESIGNS)),
    check("page_tests_decision", oneOf(t.decision, PAGE_TEST_DECISIONS)),
    check("page_tests_dates", sql.raw(`"ends_on" >= "starts_on"`)),
    check("page_tests_lift", sql.raw(`"lift_percent" between 1 and ${LIMITS.pageTestLiftPercent}`)),
    check("page_tests_page_bytes", maxBytes(t.page, LIMITS.landingPathBytes)),
    check(
      "page_tests_variant_page",
      sql.raw(`("design" = 'two_pages') = ("variant_page" is not null) and "variant_page" is distinct from "page"`),
    ),
    check("page_tests_result_source", sql.raw(`("design" = 'entered') = ("result_source" is not null)`)),
    check(
      "page_tests_results",
      sql.raw(
        `num_nonnulls("control_sessions", "control_conversions", "variant_sessions", "variant_conversions") = 0 or ("design" = 'entered' and num_nonnulls("control_sessions", "control_conversions", "variant_sessions", "variant_conversions") = 4 and "control_conversions" between 0 and "control_sessions" and "variant_conversions" between 0 and "variant_sessions")`,
      ),
    ),
    check("page_tests_decided", sql.raw(`num_nonnulls("decision", "decided_by", "decided_at") in (0, 3)`)),
  ],
);

export const clientSites = core.table(
  "client_sites",
  {
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    host: text("host").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.clientId, t.host] }),
    check("client_sites_host", sql.raw(`"host" ~ '^[a-z0-9.-]{4,253}$'`)),
  ],
);

export const pageAudits = core.table(
  "page_audits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id")
      .notNull()
      .references(() => clients.id),
    url: text("url").notNull(),
    status: text("status", { enum: PAGE_AUDIT_STATUSES }).notNull().default("running"),
    error: text("error"),
    report: jsonb("report").$type<PageReport>(),
    requestedBy: uuid("requested_by")
      .notNull()
      .references(() => users.id),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    unique("page_audits_client_id").on(t.clientId, t.id),
    index("page_audits_client_created").on(t.clientId, t.createdAt.desc()),
    check("page_audits_status", oneOf(t.status, PAGE_AUDIT_STATUSES)),
    check("page_audits_url_length", sql.raw(`char_length("url") <= ${LIMITS.pageUrlChars}`)),
    check(
      "page_audits_finished",
      sql.raw(
        `("status" = 'done') = ("report" is not null) and ("status" = 'failed') = ("error" is not null) and ("status" = 'running') = ("finished_at" is null)`,
      ),
    ),
  ],
);

export const pageFindings = core.table(
  "page_findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    auditId: uuid("audit_id").notNull(),
    position: integer("position").notNull(),
    key: text("key").notNull(),
    area: text("area", { enum: FINDING_AREAS }).notNull(),
    severity: text("severity", { enum: FINDING_SEVERITIES }).notNull(),
    problem: text("problem").notNull(),
    evidence: text("evidence").notNull(),
    fix: text("fix").notNull(),
  },
  (t) => [
    unique("page_findings_audit_key").on(t.auditId, t.key),
    foreignKey({ columns: [t.clientId, t.auditId], foreignColumns: [pageAudits.clientId, pageAudits.id] }),
    check("page_findings_area", oneOf(t.area, FINDING_AREAS)),
    check("page_findings_severity", oneOf(t.severity, FINDING_SEVERITIES)),
  ],
);

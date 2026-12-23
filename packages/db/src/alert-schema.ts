import {
  ALERT_CHANNELS,
  ALERT_RULES,
  LIMITS,
  TEAM_MESSAGE_KINDS,
  TEAM_MESSAGE_STATES,
  type TeamMessage,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { clients, core } from "./schema.ts";
import { maxBytes, oneOf } from "./sql-checks.ts";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const clientId = () =>
  text("client_id")
    .notNull()
    .references(() => clients.id);

export const alertRules = core.table(
  "alert_rules",
  {
    clientId: clientId(),
    rule: text("rule", { enum: ALERT_RULES }).notNull(),
    enabled: boolean("enabled").notNull(),
    threshold: integer("threshold"),
  },
  (t) => [
    primaryKey({ name: "alert_rules_pk", columns: [t.clientId, t.rule] }),
    check("alert_rules_rule", oneOf(t.rule, ALERT_RULES)),
    check("alert_rules_threshold", sql.raw(`"threshold" > 0`)),
  ],
);

export const alerts = core.table(
  "alerts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    rule: text("rule", { enum: ALERT_RULES }).notNull(),
    subject: text("subject").notNull(),
    title: text("title").notNull(),
    detail: text("detail").notNull(),
    path: text("path").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("alerts_rule", oneOf(t.rule, ALERT_RULES)),
    check("alerts_subject_bytes", maxBytes(t.subject, LIMITS.externalTextBytes)),
    check("alerts_title_chars", sql.raw(`char_length("title") between 1 and ${LIMITS.alertTitleChars}`)),
    check("alerts_detail_chars", sql.raw(`char_length("detail") between 1 and ${LIMITS.alertDetailChars}`)),
    index("alerts_client_created").on(t.clientId, t.createdAt.desc()),
  ],
);

export const alertRecipients = core.table(
  "alert_recipients",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: clientId(),
    channel: text("channel", { enum: ALERT_CHANNELS }).notNull(),
    address: text("address").notNull(),
    alerts: boolean("alerts").notNull(),
    dailySummary: boolean("daily_summary").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("alert_recipients_client_id").on(t.clientId, t.id),
    unique("alert_recipients_address").on(t.clientId, t.channel, t.address),
    check("alert_recipients_channel", oneOf(t.channel, ALERT_CHANNELS)),
    check("alert_recipients_address_bytes", maxBytes(t.address, LIMITS.emailBytes)),
  ],
);

export const teamMessages = core.table(
  "team_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    clientId: text("client_id").notNull(),
    recipientId: uuid("recipient_id").notNull(),
    kind: text("kind", { enum: TEAM_MESSAGE_KINDS }).notNull(),
    ref: text("ref").notNull(),
    message: jsonb("message").$type<TeamMessage>().notNull(),
    state: text("state", { enum: TEAM_MESSAGE_STATES }).notNull().default("queued"),
    attempts: smallint("attempts").notNull().default(0),
    error: text("error"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    foreignKey({
      name: "team_messages_recipient_fk",
      columns: [t.clientId, t.recipientId],
      foreignColumns: [alertRecipients.clientId, alertRecipients.id],
    }).onDelete("cascade"),
    unique("team_messages_once").on(t.recipientId, t.kind, t.ref),
    check("team_messages_kind", oneOf(t.kind, TEAM_MESSAGE_KINDS)),
    check("team_messages_state", oneOf(t.state, TEAM_MESSAGE_STATES)),
    check("team_messages_message_bytes", sql.raw(`octet_length("message"::text) <= ${LIMITS.teamMessageBytes}`)),
    index("team_messages_latest").on(t.recipientId, t.createdAt),
    index("team_messages_open")
      .on(t.clientId, t.createdAt)
      .where(oneOf(t.state, ["queued", "sending"])),
  ],
);

import { localDate, clientEnvName } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  parseBaseUrl,
  health,
  collectPages,
  requestJson,
  type Adapter,
  type EngineHttp,
  type HttpSettings,
  type WriteResult,
} from "../kit/index.ts";
import { dayTally, type MessagingCampaignState, type MessagingRecord } from "../messaging/records.ts";
import {
  campaignSchema,
  campaignsResponseSchema,
  contactsResponseSchema,
  conversationsResponseSchema,
  inboxesResponseSchema,
  labelsResponseSchema,
  MESSAGE_TYPE,
  MESSAGES_PAGE_SIZE,
  messagesResponseSchema,
  WHATSAPP_CHANNEL,
  type ChatwootCampaign,
  type ChatwootInbox,
  type WhatsappTemplate,
} from "./schemas.ts";

export type ChatwootConfig = {
  readonly http: EngineHttp;
  readonly accountId: number;
  readonly timeZone: string;
  readonly now: () => Date;
};

const IDEMPOTENCY_PREFIX = "citeladder:";
const accountIdSchema = z.coerce.number().int().positive();

export function chatwootHttpFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): EngineHttp | null {
  const baseUrl = blankToNull(env["CHATWOOT_BASE_URL"]);
  const token = blankToNull(env["CHATWOOT_API_TOKEN"]);
  if (baseUrl === null || token === null) return null;
  return engineHttp(
    { engine: "chatwoot", baseUrl: parseBaseUrl("CHATWOOT_BASE_URL", baseUrl), headers: { api_access_token: token } },
    settings,
  );
}

export type ChatwootAccount =
  | { readonly kind: "set"; readonly accountId: number }
  | { readonly kind: "unset" }
  | { readonly kind: "invalid"; readonly variable: string };

export function chatwootAccount(env: NodeJS.ProcessEnv, clientSlug: string): ChatwootAccount {
  const variable = clientEnvName({ prefix: "CHATWOOT_ACCOUNT_ID", clientSlug });
  const raw = blankToNull(env[variable]);
  if (raw === null) return { kind: "unset" };
  const parsed = accountIdSchema.safeParse(raw);
  return parsed.success ? { kind: "set", accountId: parsed.data } : { kind: "invalid", variable };
}

function accountPath(cfg: ChatwootConfig, path: string): string {
  return `/api/v1/accounts/${cfg.accountId}${path}`;
}

async function whatsappInboxes(cfg: ChatwootConfig): Promise<Map<number, ChatwootInbox>> {
  const response = await requestJson(cfg.http, {
    method: "GET",
    path: accountPath(cfg, "/inboxes"),
    schema: inboxesResponseSchema,
  });
  return new Map(
    response.payload.filter((inbox) => inbox.channel_type === WHATSAPP_CHANNEL).map((inbox) => [inbox.id, inbox]),
  );
}

async function campaigns(cfg: ChatwootConfig): Promise<ChatwootCampaign[]> {
  return requestJson(cfg.http, {
    method: "GET",
    path: accountPath(cfg, "/campaigns"),
    schema: campaignsResponseSchema,
  });
}

function templateOf(inbox: ChatwootInbox | undefined, wanted: { readonly name: string; readonly language: string }) {
  return inbox?.message_templates?.find(
    (template) => template.name === wanted.name && template.language === wanted.language,
  );
}

const REJECTED_TEMPLATE = new Set(["REJECTED", "DISABLED", "PAUSED"]);

function templateState(template: WhatsappTemplate | undefined): MessagingCampaignState | null {
  if (template?.status === "APPROVED") return null;
  return template !== undefined && REJECTED_TEMPLATE.has(template.status) ? "template_rejected" : "template_pending";
}

function hasStarted(campaign: ChatwootCampaign, now: Date): boolean {
  if (campaign.campaign_status !== "active") return true;
  return (
    campaign.scheduled_at !== null &&
    campaign.scheduled_at !== undefined &&
    campaign.scheduled_at * 1_000 <= now.getTime()
  );
}

function campaignState(
  campaign: ChatwootCampaign,
  inbox: ChatwootInbox | undefined,
  now: Date,
): MessagingCampaignState {
  if (campaign.campaign_status === "completed") return "ended";
  const template = campaign.template_params ?? null;
  const blocked = template === null ? "template_pending" : templateState(templateOf(inbox, template));
  if (blocked !== null) return blocked;
  return hasStarted(campaign, now) ? "live" : "scheduled";
}

type Outcome = {
  readonly date: string;
  readonly delivered: boolean;
  readonly read: boolean;
  readonly replied: boolean;
};

type Message = z.infer<typeof messagesResponseSchema>["payload"][number];

async function allMessages(cfg: ChatwootConfig, conversationId: number): Promise<Message[]> {
  const fetchPage = async (_: number, collected: readonly Message[]) => {
    const oldest = collected.at(-1)?.id;
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: accountPath(cfg, `/conversations/${conversationId}/messages`),
      query: oldest === undefined ? [] : [["before", String(oldest)]],
      schema: messagesResponseSchema,
    });
    return response.payload.toSorted((a, b) => b.id - a.id);
  };
  return collectPages(fetchPage, (_, rows) => rows.length >= MESSAGES_PAGE_SIZE);
}

async function conversationOutcome(
  cfg: ChatwootConfig,
  conversation: { id: number; created_at: number },
): Promise<Outcome | null> {
  const messages = await allMessages(cfg, conversation.id);
  const ordered = messages.toSorted((a, b) => a.created_at - b.created_at || a.id - b.id);
  const sent = ordered.find((message) => message.message_type === MESSAGE_TYPE.outgoing);
  if (sent === undefined) return null;
  return {
    date: localDate(new Date(conversation.created_at * 1_000), cfg.timeZone),
    delivered: sent.status === "delivered" || sent.status === "read",
    read: sent.status === "read",
    replied: ordered.some((message) => message.message_type === MESSAGE_TYPE.incoming),
  };
}

async function campaignOutcomes(
  cfg: ChatwootConfig,
  target: { readonly id: number; readonly from: string },
): Promise<Outcome[]> {
  const dateOf = (createdAt: number) => localDate(new Date(createdAt * 1_000), cfg.timeZone);
  const outcomes: Outcome[] = [];
  const fetchPage = async (page: number) => {
    const response = await requestJson(cfg.http, {
      method: "POST",
      path: accountPath(cfg, "/conversations/filter"),
      query: [
        ["page", String(page)],
        ["sort_by", "created_at_desc"],
      ],
      body: {
        payload: [
          {
            attribute_key: "campaign_id",
            filter_operator: "equal_to",
            values: [String(target.id)],
            query_operator: null,
          },
        ],
      },
      schema: conversationsResponseSchema,
    });
    const rows = response.data.payload;
    const recent = rows.filter((row) => dateOf(row.created_at) >= target.from);
    const read = await Promise.all(recent.map((row) => conversationOutcome(cfg, row)));
    outcomes.push(...read.filter((row) => row !== null));
    return rows;
  };
  const recentEnough = (_: number, rows: readonly { created_at: number }[]) =>
    rows.every((row) => dateOf(row.created_at) >= target.from);
  await collectPages(fetchPage, recentEnough);
  return outcomes;
}

async function* pull(cfg: ChatwootConfig, since: Date): AsyncGenerator<MessagingRecord> {
  const from = localDate(since, cfg.timeZone);
  const now = cfg.now();
  const [inboxes, all] = await Promise.all([whatsappInboxes(cfg), campaigns(cfg)]);
  const whatsapp = all.filter((campaign) => inboxes.has(campaign.inbox.id));
  for (const campaign of whatsapp) {
    const status = campaignState(campaign, inboxes.get(campaign.inbox.id), now);
    const scheduledAt = campaign.scheduled_at ?? null;
    yield {
      kind: "campaign",
      channel: "whatsapp",
      campaignId: String(campaign.id),
      name: campaign.title,
      status,
      scheduledAt: scheduledAt === null ? null : new Date(scheduledAt * 1_000).toISOString(),
      audience: null,
    };
  }
  const started = whatsapp.filter((row) => hasStarted(row, now));
  const perCampaign = await Promise.all(
    started.map(async (campaign) => ({
      campaignRef: String(campaign.id),
      outcomes: await campaignOutcomes(cfg, { id: campaign.id, from }),
    })),
  );
  const tally = dayTally();
  for (const { campaignRef, outcomes } of perCampaign) {
    for (const outcome of outcomes) {
      tally.add(
        { campaignRef, date: outcome.date },
        {
          sent: 1,
          delivered: Number(outcome.delivered),
          opened: Number(outcome.read),
          clicked: Number(outcome.replied),
        },
      );
    }
  }
  yield* tally.days("whatsapp", from);
}

export type ConsentCheck = {
  readonly withoutWhatsappConsent: (phones: readonly string[]) => Promise<number>;
};

export type ScheduleWhatsappCampaign = {
  readonly inboxId: number;
  readonly labelId: number;
  readonly title: string;
  readonly template: { readonly name: string; readonly language: string };
  readonly bodyParams: Readonly<Record<string, string>>;
  readonly scheduledAt: Date;
  readonly idempotencyKey: string;
};

async function labelPhones(cfg: ChatwootConfig, label: string): Promise<string[]> {
  const fetchPage = async (page: number) => {
    const response = await requestJson(cfg.http, {
      method: "POST",
      path: accountPath(cfg, "/contacts/filter"),
      query: [["page", String(page)]],
      body: {
        payload: [{ attribute_key: "labels", filter_operator: "equal_to", values: [label], query_operator: null }],
      },
      schema: contactsResponseSchema,
    });
    return response.payload;
  };
  const contacts = await collectPages(fetchPage, () => true);
  return contacts.flatMap((row) => blankToNull(row.phone_number ?? undefined) ?? []);
}

async function audienceCheck(
  cfg: ChatwootConfig,
  input: ScheduleWhatsappCampaign,
  consent: ConsentCheck,
): Promise<
  Extract<WriteResult, { kind: "drifted" | "refused" }> | { readonly kind: "ok"; readonly template: WhatsappTemplate }
> {
  const [inboxes, labels] = await Promise.all([
    whatsappInboxes(cfg),
    requestJson(cfg.http, { method: "GET", path: accountPath(cfg, "/labels"), schema: labelsResponseSchema }),
  ]);
  const inbox = inboxes.get(input.inboxId);
  if (inbox === undefined)
    return { kind: "drifted", note: `inbox ${input.inboxId} is not a WhatsApp inbox in this account` };
  const template = templateOf(inbox, input.template);
  if (template === undefined || template.status !== "APPROVED") {
    return {
      kind: "drifted",
      note: `template ${input.template.name} is ${template?.status ?? "missing"}, expected APPROVED`,
    };
  }
  const label = labels.payload.find((row) => row.id === input.labelId);
  if (label === undefined) return { kind: "drifted", note: `label ${input.labelId} no longer exists` };
  const missing = await consent.withoutWhatsappConsent(await labelPhones(cfg, label.title));
  if (missing > 0)
    return { kind: "refused", note: `${missing} contacts in ${label.title} have no stored WhatsApp consent` };
  return { kind: "ok", template };
}

function bodyText(template: WhatsappTemplate): string {
  const body = template.components?.find((component) => component.type === "BODY")?.text;
  return blankToNull(body ?? undefined) ?? template.name;
}

export async function scheduleWhatsappCampaign(
  cfg: ChatwootConfig,
  input: ScheduleWhatsappCampaign,
  consent: ConsentCheck,
): Promise<WriteResult> {
  const marker = `${IDEMPOTENCY_PREFIX}${input.idempotencyKey}`;
  const existing = (await campaigns(cfg)).find((campaign) => campaign.description === marker);
  if (existing !== undefined) return { kind: "unchanged", ref: String(existing.id) };
  const checked = await audienceCheck(cfg, input, consent);
  if (checked.kind !== "ok") return checked;
  const created = await requestJson(cfg.http, {
    method: "POST",
    path: accountPath(cfg, "/campaigns"),
    idempotencyKey: input.idempotencyKey,
    once: true,
    body: {
      campaign: {
        title: input.title,
        description: marker,
        inbox_id: input.inboxId,
        message: bodyText(checked.template),
        scheduled_at: input.scheduledAt.toISOString(),
        audience: [{ type: "Label", id: input.labelId }],
        template_params: { ...input.template, processed_params: { body: input.bodyParams } },
      },
    },
    schema: campaignSchema,
  });
  cfg.http.logger.info("whatsapp campaign created", { engine: "chatwoot", campaignId: created.id });
  return { kind: "applied", ref: String(created.id) };
}

export const chatwoot: Adapter<ChatwootConfig, MessagingRecord> = {
  kind: "chatwoot",
  health: (cfg) =>
    health(cfg.http, async () => {
      const inboxes = await whatsappInboxes(cfg);
      return `chatwoot account ${cfg.accountId}: ${inboxes.size} WhatsApp inboxes`;
    }),
  pull,
};

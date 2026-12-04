import { LIMITS, localDate } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  parseBaseUrl,
  health,
  isNotFound,
  collectPages,
  requestJson,
  type Adapter,
  type EngineHttp,
  type HttpSettings,
  type IdempotencyLedger,
  type WriteResult,
} from "../kit/index.ts";
import { dayTally, type MessagingCampaignState, type MessagingRecord } from "../messaging/records.ts";
import {
  analyticsResponseSchema,
  ANALYTICS_TYPES,
  campaignResponseSchema,
  campaignsResponseSchema,
  campaignStatusResponseSchema,
  listsResponseSchema,
  okResponseSchema,
  subscribersResponseSchema,
  type AnalyticsType,
  type ListmonkCampaign,
  type ListmonkCampaignDetail,
  type ListmonkCampaignStatus,
  type ListmonkList,
} from "./schemas.ts";

export type ListmonkConfig = {
  readonly http: EngineHttp;
  readonly clientSlug: string;
  readonly timeZone: string;
  readonly now: () => Date;
  readonly ledger: IdempotencyLedger;
};

export const CAMPAIGN_PAGE_SIZE = 100;
const SEGMENT_TAG_PREFIX = "segment:";

export function clientTag(slug: string): string {
  return `client:${slug}`;
}

export function listmonkHttpFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): EngineHttp | null {
  const baseUrl = blankToNull(env["LISTMONK_BASE_URL"]);
  const user = blankToNull(env["LISTMONK_API_USER"]);
  const token = blankToNull(env["LISTMONK_API_TOKEN"]);
  if (baseUrl === null || user === null || token === null) return null;
  return engineHttp(
    {
      engine: "listmonk",
      baseUrl: parseBaseUrl("LISTMONK_BASE_URL", baseUrl),
      headers: { authorization: `token ${user}:${token}` },
    },
    settings,
  );
}

const STATE_OF: Readonly<Record<ListmonkCampaignStatus, MessagingCampaignState>> = {
  draft: "draft",
  scheduled: "scheduled",
  running: "live",
  paused: "paused",
  cancelled: "ended",
  finished: "ended",
};

async function clientLists(cfg: ListmonkConfig): Promise<ListmonkList[]> {
  const tag = clientTag(cfg.clientSlug);
  const response = await requestJson(cfg.http, {
    method: "GET",
    path: "/api/lists",
    query: [
      ["tag", tag],
      ["per_page", "all"],
    ],
    schema: listsResponseSchema,
  });
  return response.data.results.filter((list) => list.tags.includes(tag));
}

function ownedBy(campaign: Pick<ListmonkCampaign, "lists">, listIds: ReadonlySet<number>): boolean {
  return campaign.lists.some((list) => list.id !== null && listIds.has(list.id));
}

async function clientCampaigns(cfg: ListmonkConfig, listIds: ReadonlySet<number>): Promise<ListmonkCampaign[]> {
  let total = 0;
  const fetchPage = async (page: number) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/api/campaigns",
      query: [
        ["no_body", "true"],
        ["per_page", String(CAMPAIGN_PAGE_SIZE)],
        ["page", String(page)],
      ],
      schema: campaignsResponseSchema,
    });
    total = response.data.total;
    return response.data.results;
  };
  const all = await collectPages(fetchPage, (page) => page * CAMPAIGN_PAGE_SIZE < total);
  return all.filter((campaign) => ownedBy(campaign, listIds));
}

function segmentReach(list: ListmonkList): MessagingRecord | null {
  const tag = list.tags.find((value) => value.startsWith(SEGMENT_TAG_PREFIX));
  if (tag === undefined) return null;
  const statuses = list.subscriber_statuses;
  const reachable =
    statuses === null || statuses === undefined
      ? list.subscriber_count
      : Object.entries(statuses)
          .filter(([status]) => status !== "unsubscribed")
          .reduce((sum, [, count]) => sum + count, 0);
  return { kind: "segment_reach", channel: "email", segmentId: tag.slice(SEGMENT_TAG_PREFIX.length), reachable };
}

function idChunks(ids: readonly number[]): number[][] {
  const size = LIMITS.engineIdsPerRequest;
  return Array.from({ length: Math.ceil(ids.length / size) }, (_, index) =>
    ids.slice(index * size, (index + 1) * size),
  );
}

type AnalyticsRow = {
  readonly type: AnalyticsType;
  readonly campaignId: number;
  readonly date: string;
  readonly count: number;
};

async function analytics(cfg: ListmonkConfig, range: { readonly ids: readonly number[]; readonly from: string }) {
  const to = localDate(cfg.now(), cfg.timeZone);
  const requests = idChunks(range.ids).flatMap((ids) =>
    ANALYTICS_TYPES.map(async (type): Promise<AnalyticsRow[]> => {
      const response = await requestJson(cfg.http, {
        method: "GET",
        path: `/api/campaigns/analytics/${type}`,
        query: [...ids.map((id): [string, string] => ["id", String(id)]), ["from", range.from], ["to", to]],
        schema: analyticsResponseSchema,
      });
      return response.data.map((row) => ({
        type,
        campaignId: row.campaign_id,
        date: row.timestamp.slice(0, 10),
        count: row.count,
      }));
    }),
  );
  return (await Promise.all(requests)).flat();
}

async function* pull(cfg: ListmonkConfig, since: Date): AsyncGenerator<MessagingRecord> {
  const from = localDate(since, cfg.timeZone);
  const lists = await clientLists(cfg);
  for (const list of lists) {
    const reach = segmentReach(list);
    if (reach !== null) yield reach;
  }
  const listIds = new Set(lists.map((list) => list.id));
  const campaigns = await clientCampaigns(cfg, listIds);
  for (const campaign of campaigns) {
    const audience = campaign.lists
      .flatMap((list) => (list.id !== null && listIds.has(list.id) ? [list.name] : []))
      .join(", ");
    yield {
      kind: "campaign",
      channel: "email",
      campaignId: String(campaign.id),
      name: campaign.name,
      status: STATE_OF[campaign.status],
      scheduledAt: campaign.send_at === null ? null : new Date(campaign.send_at).toISOString(),
      audience: audience === "" ? null : audience,
    };
  }
  const started = campaigns.flatMap((campaign) =>
    campaign.started_at === null ? [] : [{ ...campaign, startedAt: new Date(campaign.started_at) }],
  );
  if (started.length === 0) return;
  const rows = await analytics(cfg, { ids: started.map((campaign) => campaign.id), from });
  const tally = dayTally();
  for (const row of rows) {
    const key = { campaignRef: String(row.campaignId), date: row.date };
    if (row.type === "views") tally.add(key, { opened: row.count });
    if (row.type === "clicks") tally.add(key, { clicked: row.count });
  }
  for (const campaign of started) {
    const date = localDate(campaign.startedAt, cfg.timeZone);
    const bounced = rows
      .filter((row) => row.type === "bounces" && row.campaignId === campaign.id)
      .reduce((sum, row) => sum + row.count, 0);
    tally.add(
      { campaignRef: String(campaign.id), date },
      { sent: campaign.sent, delivered: Math.max(0, campaign.sent - bounced) },
    );
  }
  yield* tally.days("email", from);
}

type Scoped =
  | { readonly kind: "found"; readonly campaign: ListmonkCampaignDetail }
  | Extract<WriteResult, { kind: "drifted" | "refused" }>;

async function scopedCampaign(cfg: ListmonkConfig, campaignId: number): Promise<Scoped> {
  try {
    const [lists, response] = await Promise.all([
      clientLists(cfg),
      requestJson(cfg.http, { method: "GET", path: `/api/campaigns/${campaignId}`, schema: campaignResponseSchema }),
    ]);
    if (!ownedBy(response.data, new Set(lists.map((list) => list.id)))) {
      return { kind: "refused", note: `campaign ${campaignId} does not send to ${cfg.clientSlug}'s lists` };
    }
    return { kind: "found", campaign: response.data };
  } catch (error) {
    if (isNotFound(error)) return { kind: "drifted", note: `campaign ${campaignId} no longer exists in Listmonk` };
    throw error;
  }
}

function campaignFields(campaign: ListmonkCampaignDetail) {
  return {
    name: campaign.name,
    subject: campaign.subject,
    lists: campaign.lists.flatMap((list) => (list.id === null ? [] : [list.id])),
    from_email: campaign.from_email,
    type: campaign.type,
    content_type: campaign.content_type,
    body: campaign.body,
    altbody: campaign.altbody,
    messenger: campaign.messenger,
    template_id: campaign.template_id,
    tags: campaign.tags,
    headers: campaign.headers,
  };
}

async function setStatus(
  cfg: ListmonkConfig,
  change: { readonly id: number; readonly status: "scheduled" | "paused"; readonly key: string },
) {
  await requestJson(cfg.http, {
    method: "PUT",
    path: `/api/campaigns/${change.id}/status`,
    body: { status: change.status },
    idempotencyKey: change.key,
    schema: campaignStatusResponseSchema,
  });
}

function drifted(campaign: ListmonkCampaignDetail, expected: string): WriteResult {
  return { kind: "drifted", note: `campaign ${campaign.id} is ${campaign.status}, expected ${expected}` };
}

export type EmailConsentCheck = {
  readonly withoutEmailConsent: (emails: readonly string[]) => Promise<number>;
};

type Audience = { readonly kind: "read"; readonly emails: readonly string[] } | { readonly kind: "too_large" };

async function audienceEmails(cfg: ListmonkConfig, listIds: readonly number[]): Promise<Audience> {
  if (listIds.length === 0) return { kind: "read", emails: [] };
  const size = LIMITS.listmonkSubscribersPerPage;
  const lists = new Set(listIds);
  let total = 0;
  const fetchPage = async (page: number) => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: "/api/subscribers",
      query: [
        ...listIds.map((id): [string, string] => ["list_id", String(id)]),
        ["per_page", String(size)],
        ["page", String(page)],
      ],
      schema: subscribersResponseSchema,
    });
    total = response.data.total;
    return response.data.results;
  };
  const subscribers = await collectPages(fetchPage, (page) => page * size < total);
  if (subscribers.length < total) return { kind: "too_large" };
  const reachable = subscribers.filter(
    (row) =>
      row.status !== "blocklisted" &&
      row.lists.some((list) => lists.has(list.id) && list.subscription_status !== "unsubscribed"),
  );
  return { kind: "read", emails: reachable.map((row) => row.email) };
}

async function consentRefusal(
  cfg: ListmonkConfig,
  input: { readonly campaign: ListmonkCampaignDetail; readonly consent: EmailConsentCheck },
): Promise<WriteResult | null> {
  const listIds = input.campaign.lists.flatMap((list) => (list.id === null ? [] : [list.id]));
  const audience = await audienceEmails(cfg, listIds);
  if (audience.kind === "too_large") {
    return { kind: "refused", note: `the audience of campaign ${input.campaign.id} is too large to check consent` };
  }
  const missing = await input.consent.withoutEmailConsent(audience.emails);
  if (missing === 0) return null;
  return {
    kind: "refused",
    note: `${missing} subscribers of campaign ${input.campaign.id} have no stored email consent`,
  };
}

export type ScheduleCampaign = { readonly campaignId: number; readonly sendAt: Date; readonly idempotencyKey: string };

export async function scheduleCampaign(
  cfg: ListmonkConfig,
  input: ScheduleCampaign,
  consent: EmailConsentCheck,
): Promise<WriteResult> {
  const scoped = await scopedCampaign(cfg, input.campaignId);
  if (scoped.kind !== "found") return scoped;
  const { campaign } = scoped;
  const ref = String(campaign.id);
  const sameTime = campaign.send_at !== null && Date.parse(campaign.send_at) === input.sendAt.getTime();
  if (campaign.status === "scheduled" && sameTime) return { kind: "unchanged", ref };
  if (campaign.status !== "draft") return drifted(campaign, "draft");
  const refusal = await consentRefusal(cfg, { campaign, consent });
  if (refusal !== null) return refusal;
  await requestJson(cfg.http, {
    method: "PUT",
    path: `/api/campaigns/${campaign.id}`,
    body: { ...campaignFields(campaign), send_at: input.sendAt.toISOString() },
    idempotencyKey: input.idempotencyKey,
    schema: campaignResponseSchema,
  });
  await setStatus(cfg, { id: campaign.id, status: "scheduled", key: input.idempotencyKey });
  return { kind: "applied", ref };
}

export type PauseCampaign = { readonly campaignId: number; readonly idempotencyKey: string };

export async function pauseCampaign(cfg: ListmonkConfig, input: PauseCampaign): Promise<WriteResult> {
  const scoped = await scopedCampaign(cfg, input.campaignId);
  if (scoped.kind !== "found") return scoped;
  const { campaign } = scoped;
  if (campaign.status === "paused") return { kind: "unchanged", ref: String(campaign.id) };
  if (campaign.status !== "running") return drifted(campaign, "running");
  await setStatus(cfg, { id: campaign.id, status: "paused", key: input.idempotencyKey });
  return { kind: "applied", ref: String(campaign.id) };
}

export const testRecipientsSchema = z.array(z.email()).min(1).max(LIMITS.testSendRecipients);

export type SendTest = { readonly campaignId: number; readonly to: readonly string[]; readonly idempotencyKey: string };

export async function sendTest(cfg: ListmonkConfig, input: SendTest): Promise<WriteResult> {
  const subscribers = testRecipientsSchema.parse(input.to);
  const ref = String(input.campaignId);
  if (await cfg.ledger.seen(input.idempotencyKey)) return { kind: "unchanged", ref };
  const scoped = await scopedCampaign(cfg, input.campaignId);
  if (scoped.kind !== "found") return scoped;
  await requestJson(cfg.http, {
    method: "POST",
    path: `/api/campaigns/${input.campaignId}/test`,
    body: { ...campaignFields(scoped.campaign), subscribers },
    idempotencyKey: input.idempotencyKey,
    once: true,
    schema: okResponseSchema,
  });
  await cfg.ledger.record(input.idempotencyKey);
  return { kind: "applied", ref };
}

export const listmonk: Adapter<ListmonkConfig, MessagingRecord> = {
  kind: "listmonk",
  health: (cfg) =>
    health(cfg.http, async () => {
      await requestJson(cfg.http, { method: "GET", path: "/api/health", schema: okResponseSchema });
      return "listmonk healthy";
    }),
  pull,
};

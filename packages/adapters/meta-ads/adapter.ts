import { createHash } from "node:crypto";
import { LIMITS, clientEnvName } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  EngineHttpError,
  health,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type HealthResult,
  type HttpSettings,
  type IdempotencyLedger,
  type WriteResult,
  parseSetting,
} from "../kit/index.ts";

export type MetaAdsConfig = {
  readonly http: EngineHttp;
  readonly adAccountId: string;
  readonly pageId: string | null;
  readonly ledger: IdempotencyLedger;
};

export type MetaAdsTarget = Omit<MetaAdsConfig, "ledger">;

const missingObjectSchema = z.object({ error: z.object({ code: z.literal(100), error_subcode: z.literal(33) }) });
const PAGE_SIZE = 500;
export const numericId = z.string().regex(/^\d{1,30}$/);
const paise = z.string().regex(/^\d+$/).transform(Number);
const metaStatus = z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"]);

const successSchema = z.object({ success: z.literal(true) });
const campaignSchema = z.object({ id: numericId, daily_budget: paise.optional() });
const adSchema = z.object({ id: numericId, status: metaStatus, creative: z.object({ id: numericId }).optional() });
const audienceSchema = z.object({ id: numericId, name: z.string() });
const createdSchema = z.object({ id: numericId });
const uploadSchema = z.object({ num_received: z.number().int(), num_invalid_entries: z.number().int() });

function isMissingObject(error: unknown): boolean {
  if (!(error instanceof EngineHttpError)) return false;
  try {
    return missingObjectSchema.safeParse(JSON.parse(error.body)).success;
  } catch {
    return false;
  }
}

function pageSchema<T extends z.ZodType>(row: T) {
  return z.object({
    data: z.array(row),
    paging: z.object({ cursors: z.object({ after: z.string() }).optional(), next: z.string().optional() }).optional(),
  });
}

export function metaAdsTargetFromEnv(
  env: NodeJS.ProcessEnv,
  input: { readonly clientSlug: string; readonly settings: HttpSettings },
): MetaAdsTarget | null {
  const baseUrl = blankToNull(env["META_GRAPH_BASE_URL"]);
  const token = blankToNull(env[clientEnvName({ prefix: "META_ACCESS_TOKEN", clientSlug: input.clientSlug })]);
  const accountVariable = clientEnvName({ prefix: "META_AD_ACCOUNT", clientSlug: input.clientSlug });
  const account = blankToNull(env[accountVariable]);
  const page = blankToNull(env[clientEnvName({ prefix: "META_PAGE_ID", clientSlug: input.clientSlug })]);
  if (baseUrl === null || token === null || account === null) return null;
  const http = engineHttp(
    {
      engine: "meta_ads",
      baseUrl: parseBaseUrl("META_GRAPH_BASE_URL", baseUrl),
      headers: { authorization: `Bearer ${token}` },
    },
    input.settings,
  );
  return {
    http,
    adAccountId: parseSetting(accountVariable, { schema: numericId, value: account.replace(/^act_/, "") }),
    pageId: numericId.safeParse(page).data ?? null,
  };
}

export function accountPath(cfg: Pick<MetaAdsConfig, "adAccountId">, edge: string): string {
  return `/act_${cfg.adAccountId}/${edge}`;
}

export async function readNode<T>(cfg: MetaAdsConfig, input: { id: string; fields: string; schema: z.ZodType<T> }) {
  try {
    return await requestJson(cfg.http, {
      method: "GET",
      path: `/${input.id}`,
      query: [["fields", input.fields]],
      schema: input.schema,
    });
  } catch (error) {
    if (isMissingObject(error)) return null;
    throw error;
  }
}

export async function listEdge<T>(
  cfg: MetaAdsConfig,
  input: { edge: string; fields: string; schema: z.ZodType<T>; node?: string },
) {
  const schema = pageSchema(input.schema);
  const path = input.node === undefined ? accountPath(cfg, input.edge) : `/${input.node}/${input.edge}`;
  const rows: T[] = [];
  const page = async (after: string | null, count: number): Promise<T[]> => {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path,
      query: [
        ["fields", input.fields],
        ["limit", String(PAGE_SIZE)],
        ...(after === null ? [] : [["after", after] as const]),
      ],
      schema,
    });
    rows.push(...response.data);
    const next = response.paging?.next === undefined ? undefined : response.paging.cursors?.after;
    if (next === undefined) return rows;
    if (count >= LIMITS.engineListPages) throw new Error(`${path} has more pages than the adapter reads`);
    return page(next, count + 1);
  };
  return page(null, 1);
}

type MetaPost = { readonly path: string; readonly body: unknown; readonly idempotencyKey: string };

export async function postNode(cfg: MetaAdsConfig, input: MetaPost) {
  return requestJson(cfg.http, { method: "POST", ...input, schema: z.unknown() });
}

export async function createNodeOnce(cfg: MetaAdsConfig, input: MetaPost) {
  return requestJson(cfg.http, { method: "POST", ...input, once: true, schema: z.unknown() });
}

export async function uploadOnce(cfg: MetaAdsConfig, input: { readonly path: string; readonly form: FormData }) {
  return requestJson(cfg.http, {
    method: "POST",
    ...input,
    once: true,
    timeoutMs: LIMITS.metaVideoUploadMs,
    schema: z.unknown(),
  });
}

export function metaAdsHealth(cfg: MetaAdsConfig): Promise<HealthResult> {
  return health(cfg.http, async () => {
    const page = await requestJson(cfg.http, {
      method: "GET",
      path: accountPath(cfg, "campaigns"),
      query: [
        ["fields", "id"],
        ["limit", "1"],
      ],
      schema: pageSchema(z.object({ id: numericId })),
    });
    return `ad account act_${cfg.adAccountId} answers (${page.data.length > 0 ? "has" : "no"} campaigns)`;
  });
}

export type ApplyBudget = {
  readonly campaignId: string;
  readonly dailyBudgetPaise: number;
  readonly expectedPaise: number;
  readonly idempotencyKey: string;
};

export async function applyBudget(cfg: MetaAdsConfig, input: ApplyBudget): Promise<WriteResult> {
  if (!Number.isSafeInteger(input.dailyBudgetPaise) || input.dailyBudgetPaise <= 0) {
    return { kind: "refused", note: "the daily budget must be a positive whole number of paise" };
  }
  const campaign = await readNode(cfg, { id: input.campaignId, fields: "id,daily_budget", schema: campaignSchema });
  if (campaign === null) return { kind: "drifted", note: `campaign ${input.campaignId} no longer exists in Meta` };
  if (campaign.daily_budget === undefined || campaign.daily_budget === 0) {
    return {
      kind: "refused",
      note: `campaign ${campaign.id} has no campaign daily budget (ad set or lifetime budget)`,
    };
  }
  if (campaign.daily_budget === input.dailyBudgetPaise) return { kind: "unchanged", ref: campaign.id };
  if (campaign.daily_budget !== input.expectedPaise) {
    return {
      kind: "drifted",
      note: `campaign ${campaign.id} daily budget is ${campaign.daily_budget} paise, expected ${input.expectedPaise}`,
    };
  }
  await postNode(cfg, {
    path: `/${campaign.id}`,
    body: { daily_budget: input.dailyBudgetPaise },
    idempotencyKey: input.idempotencyKey,
  });
  return { kind: "applied", ref: campaign.id };
}

async function pauseOne(cfg: MetaAdsConfig, input: { readonly adId: string; readonly idempotencyKey: string }) {
  const parsed = successSchema.safeParse(
    await postNode(cfg, { path: `/${input.adId}`, body: { status: "PAUSED" }, idempotencyKey: input.idempotencyKey }),
  );
  if (!parsed.success) throw new Error(`Meta did not confirm pausing ad ${input.adId}`);
}

export type PauseAd = { readonly adId: string; readonly idempotencyKey: string };

export async function pauseAd(cfg: MetaAdsConfig, input: PauseAd): Promise<WriteResult> {
  const ad = await readNode(cfg, { id: input.adId, fields: "id,status", schema: adSchema });
  if (ad === null) return { kind: "drifted", note: `ad ${input.adId} no longer exists in Meta` };
  if (ad.status === "PAUSED") return { kind: "unchanged", ref: ad.id };
  if (ad.status !== "ACTIVE") return { kind: "drifted", note: `ad ${ad.id} is ${ad.status}, expected ACTIVE` };
  await pauseOne(cfg, { adId: ad.id, idempotencyKey: input.idempotencyKey });
  return { kind: "applied", ref: ad.id };
}

export type RetireCreative = { readonly creativeId: string; readonly idempotencyKey: string };

export async function retireCreative(cfg: MetaAdsConfig, input: RetireCreative): Promise<WriteResult> {
  const ads = await listEdge(cfg, { edge: "ads", fields: "id,status,creative", schema: adSchema });
  const using = ads.filter((ad) => ad.creative?.id === input.creativeId);
  if (using.length === 0) return { kind: "drifted", note: `no ad uses creative ${input.creativeId}` };
  const active = using.filter((ad) => ad.status === "ACTIVE");
  if (active.length === 0) return { kind: "unchanged", ref: input.creativeId };
  await Promise.all(
    active.map((ad) => pauseOne(cfg, { adId: ad.id, idempotencyKey: `${input.idempotencyKey}:${ad.id}` })),
  );
  return { kind: "applied", ref: input.creativeId };
}

export type AudienceMember = {
  readonly email: string | null;
  readonly phone: string | null;
  readonly adsConsent: boolean;
};

export type SyncCustomAudience = {
  readonly segmentId: string;
  readonly name: string;
  readonly members: readonly AudienceMember[];
  readonly idempotencyKey: string;
};

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function hashedIdentifiers(members: readonly AudienceMember[]) {
  const consented = members.filter((member) => member.adsConsent);
  const emails = consented.flatMap((member) => {
    const email = member.email?.trim().toLowerCase() ?? "";
    return email.includes("@") ? [sha256(email)] : [];
  });
  const phones = consented.flatMap((member) => {
    const digits = member.phone?.replaceAll(/\D/g, "") ?? "";
    return digits.length >= 8 ? [sha256(digits)] : [];
  });
  return { emails: [...new Set(emails)], phones: [...new Set(phones)], skipped: members.length - consented.length };
}

async function audienceFor(cfg: MetaAdsConfig, input: SyncCustomAudience): Promise<string> {
  const audiences = await listEdge(cfg, { edge: "customaudiences", fields: "id,name", schema: audienceSchema });
  const existing = audiences.find((audience) => audience.name === input.name);
  if (existing !== undefined) return existing.id;
  const created = createdSchema.parse(
    await postNode(cfg, {
      path: accountPath(cfg, "customaudiences"),
      body: {
        name: input.name,
        subtype: "CUSTOM",
        description: `CiteLadder segment ${input.segmentId}`,
        customer_file_source: "USER_PROVIDED_ONLY",
      },
      idempotencyKey: `${input.idempotencyKey}:create`,
    }),
  );
  return created.id;
}

type Upload = {
  readonly audienceId: string;
  readonly schema: "EMAIL_SHA256" | "PHONE_SHA256";
  readonly hashes: readonly string[];
  readonly key: string;
};

async function upload(cfg: MetaAdsConfig, input: Upload) {
  const batches = Array.from({ length: Math.ceil(input.hashes.length / LIMITS.metaAudienceBatch) }, (_, index) =>
    input.hashes.slice(index * LIMITS.metaAudienceBatch, (index + 1) * LIMITS.metaAudienceBatch),
  );
  const results = await batches.reduce<Promise<z.infer<typeof uploadSchema>[]>>(
    async (previous, batch, index) => [
      ...(await previous),
      uploadSchema.parse(
        await postNode(cfg, {
          path: `/${input.audienceId}/users`,
          body: { payload: { schema: input.schema, data: batch } },
          idempotencyKey: `${input.key}:${input.schema}:${index}`,
        }),
      ),
    ],
    Promise.resolve([]),
  );
  return results.reduce((sum, result) => sum + result.num_received - result.num_invalid_entries, 0);
}

export async function syncCustomAudience(cfg: MetaAdsConfig, input: SyncCustomAudience): Promise<WriteResult> {
  const hashed = hashedIdentifiers(input.members);
  if (hashed.emails.length + hashed.phones.length === 0) {
    return { kind: "refused", note: `segment ${input.segmentId} has no consented members with an email or phone` };
  }
  const audienceId = await audienceFor(cfg, input);
  if (await cfg.ledger.seen(input.idempotencyKey)) return { kind: "unchanged", ref: audienceId };
  const accepted =
    (await upload(cfg, { audienceId, schema: "EMAIL_SHA256", hashes: hashed.emails, key: input.idempotencyKey })) +
    (await upload(cfg, { audienceId, schema: "PHONE_SHA256", hashes: hashed.phones, key: input.idempotencyKey }));
  await cfg.ledger.record(input.idempotencyKey);
  cfg.http.logger.info("meta audience synced", {
    audienceId,
    segmentId: input.segmentId,
    accepted,
    skippedWithoutConsent: hashed.skipped,
  });
  return { kind: "applied", ref: audienceId };
}

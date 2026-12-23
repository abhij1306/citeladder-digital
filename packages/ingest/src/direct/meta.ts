import { z } from "zod";
import type { AccessOf, SourceBases } from "./access.ts";
import { dayPull } from "./days.ts";
import {
  callSource,
  hideSecrets,
  SourceAccessError,
  SourceBusyError,
  SourceMissingError,
  SourceTooLargeError,
  type SourceHttp,
} from "./http.ts";
import { definePull, smaller, type StreamPull } from "./stream.ts";
import { metaCreativeContentShape } from "../meta-creative.ts";

const PLATFORM = "Meta";
const MINUTE_MS = 60_000;
const BUSY_MS = 5 * MINUTE_MS;
const BUSY_CODES = new Set([4, 17, 32, 613]);
const BUSY_RANGE = { from: 80_000, to: 80_014 } as const;
const ACCESS_CODES = new Set([10, 102, 190]);
const PERMISSION_RANGE = { from: 200, to: 299 } as const;
const MISSING_CODE = 100;
const MISSING_SUBCODE = 33;
const TOO_MUCH_SUBCODE = 1_487_534;
const TOO_MUCH_TEXT = /reduce the amount of data/i;
const INSIGHT_DAYS = 14;
const INSIGHT_PAGE = 500;
const ENTITY_PAGE = 200;

const errorSchema = z.object({
  error: z.object({
    message: z.string().default("no reason given"),
    code: z.number().optional(),
    error_subcode: z.number().optional(),
  }),
});
const usageSchema = z.record(z.string(), z.array(z.object({ estimated_time_to_regain_access: z.number().default(0) })));

const id = z.union([z.string(), z.number()]).transform(String);
const paging = z
  .object({ cursors: z.object({ after: z.string() }).optional(), next: z.string().optional() })
  .optional();
const listOf = <T extends z.ZodType>(row: T) => z.object({ data: z.array(row), paging });

export type MetaRequest<T> = {
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly schema: z.ZodType<T>;
};
export type MetaClient = {
  readonly get: <T>(request: MetaRequest<T>) => Promise<{ readonly data: T; readonly headers: Headers }>;
};

const within = (code: number, range: { readonly from: number; readonly to: number }) =>
  code >= range.from && code <= range.to;

function regainMs(headers: Headers): number {
  try {
    const usage = usageSchema.parse(JSON.parse(headers.get("x-business-use-case-usage") ?? "{}"));
    const minutes = Math.max(
      0,
      ...Object.values(usage).flatMap((rows) => rows.map((row) => row.estimated_time_to_regain_access)),
    );
    return minutes > 0 ? minutes * MINUTE_MS : BUSY_MS;
  } catch {
    return BUSY_MS;
  }
}

export function metaClient(
  access: AccessOf<"facebook_marketing">,
  deps: { readonly http: SourceHttp; readonly bases: SourceBases },
): MetaClient {
  return {
    get: async ({ path, query, schema }) => {
      const answer = await callSource(deps.http, {
        platform: PLATFORM,
        url: `${deps.bases.meta}${path}?${new URLSearchParams(query).toString()}`,
        headers: { authorization: `Bearer ${access.token}` },
        secrets: [access.token],
      });
      const failed = errorSchema.safeParse(answer.json);
      if (!failed.success) {
        if (answer.status !== 200) throw new Error(`${PLATFORM} answered ${answer.status}`);
        return { data: schema.parse(answer.json), headers: answer.headers };
      }
      const { message, code = 0, error_subcode: subcode } = failed.data.error;
      const reason = hideSecrets(message, [access.token]);
      if (subcode === TOO_MUCH_SUBCODE || TOO_MUCH_TEXT.test(message)) throw new SourceTooLargeError(reason);
      if (BUSY_CODES.has(code) || within(code, BUSY_RANGE)) {
        throw new SourceBusyError("Meta is limiting requests for this ad account", regainMs(answer.headers));
      }
      if (ACCESS_CODES.has(code) || within(code, PERMISSION_RANGE) || answer.status === 401) {
        throw new SourceAccessError(`Meta refused access: ${reason}`);
      }
      if (code === MISSING_CODE && subcode === MISSING_SUBCODE) throw new SourceMissingError(reason);
      throw new Error(`Meta refused the request: ${reason}`);
    },
  };
}

const actionList = z
  .array(z.looseObject({ action_type: z.string(), value: z.union([z.string(), z.number()]) }))
  .default([]);
const insightSchema = z.object({
  campaign_id: id,
  campaign_name: z.string().default(""),
  adset_id: id,
  ad_id: id,
  date_start: z.iso.date(),
  date_stop: z.iso.date(),
  spend: z.string().default("0"),
  impressions: z.string().default("0"),
  reach: z.string().nullable().default(null),
  clicks: z.string().default("0"),
  actions: actionList,
  action_values: actionList,
});

const campaignSchema = z.object({
  id,
  name: z.string(),
  objective: z.string().nullable().default(null),
  effective_status: z.string().default("UNKNOWN"),
  daily_budget: z.string().nullable().default(null),
});

const creativeSchema = z.object({
  id,
  name: z.string().nullable().default(null),
  ...metaCreativeContentShape,
  url_tags: z.string().nullable().default(null),
  thumbnail_url: z.string().nullable().default(null),
});
const adSchema = z.object({
  id,
  campaign_id: id,
  adset_id: id,
  name: z.string().nullable().default(null),
  effective_status: z.string().default("UNKNOWN"),
  creative: creativeSchema.nullable().default(null),
});

const CAMPAIGN_STATUSES = ["ACTIVE", "PAUSED", "ARCHIVED", "IN_PROCESS", "WITH_ISSUES"];
export const AD_STATUSES = [
  ...CAMPAIGN_STATUSES,
  "ADSET_PAUSED",
  "CAMPAIGN_PAUSED",
  "DISAPPROVED",
  "PENDING_REVIEW",
  "PENDING_BILLING_INFO",
  "PREAPPROVED",
];
const CAMPAIGN_FIELDS = "id,name,objective,effective_status,daily_budget";
const EVERY_AD = JSON.stringify([{ field: "ad.effective_status", operator: "IN", value: [...AD_STATUSES, "DELETED"] }]);

function nextOf(page: { readonly paging?: z.infer<typeof paging> }): string | null {
  return page.paging?.next === undefined ? null : (page.paging.cursors?.after ?? null);
}

const listState = z.object({ after: z.string().nullable(), size: z.number().int().positive() });
type ListState = z.infer<typeof listState>;
const campaignListState = listState.extend({ listed: z.array(z.string()).default([]) });
const firstPage = (): ListState => ({ after: null, size: ENTITY_PAGE });

type ListInput<T> = {
  readonly client: MetaClient;
  readonly path: string;
  readonly query: Readonly<Record<string, string>>;
  readonly row: z.ZodType<T>;
};

async function listPage<T>(input: ListInput<T>, { after, size }: ListState) {
  try {
    const { data } = await input.client.get({
      path: input.path,
      query: { ...input.query, limit: String(size), ...(after === null ? {} : { after }) },
      schema: listOf(input.row),
    });
    const next = nextOf(data);
    return { rows: data.data, state: { after: next, size }, done: next === null };
  } catch (error) {
    if (!(error instanceof SourceTooLargeError) || size === 1) throw error;
    return { rows: [], state: { after, size: smaller(size) }, done: false };
  }
}

export async function everyMetaRow<T>(input: ListInput<T>, most: number): Promise<readonly T[]> {
  const rows: T[] = [];
  let state: ListState = firstPage();
  for (;;) {
    const page = await listPage(input, state);
    rows.push(...page.rows);
    if (rows.length > most) throw new SourceTooLargeError(`Meta returned more than ${most} rows`);
    if (page.done) return rows;
    state = page.state;
  }
}

function latest<T extends { readonly id: string }>(rows: readonly T[]) {
  return [...new Map(rows.map((row) => [row.id, { key: row.id, data: row }])).values()];
}

type Campaign = z.infer<typeof campaignSchema>;

const storedInsightSchema = insightSchema.omit({ campaign_name: true });

async function campaignById(client: MetaClient, row: z.infer<typeof insightSchema>): Promise<Campaign> {
  try {
    const path = `/${row.campaign_id}`;
    return (await client.get({ path, query: { fields: CAMPAIGN_FIELDS }, schema: campaignSchema })).data;
  } catch (error) {
    if (!(error instanceof SourceMissingError)) throw error;
    const { campaign_id: id, campaign_name: name } = row;
    return { id, name, objective: null, effective_status: "DELETED", daily_budget: null };
  }
}

export function metaStreams(
  client: MetaClient,
  input: { readonly accountId: string; readonly today: string },
): readonly StreamPull[] {
  const edge = (name: string) => `/act_${input.accountId}/${name}`;
  const known = new Set<string>();
  const unlisted = async (rows: readonly z.infer<typeof insightSchema>[]): Promise<readonly Campaign[]> => {
    const missing = new Map(rows.filter((row) => !known.has(row.campaign_id)).map((row) => [row.campaign_id, row]));
    const found: Campaign[] = [];
    for (const row of missing.values()) found.push(await campaignById(client, row));
    for (const id of missing.keys()) known.add(id);
    return found;
  };
  const campaignList: ListInput<Campaign> = {
    client,
    path: edge("campaigns"),
    query: { fields: CAMPAIGN_FIELDS, effective_status: JSON.stringify(CAMPAIGN_STATUSES) },
    row: campaignSchema,
  };
  const adList: ListInput<z.infer<typeof adSchema>> = {
    client,
    path: edge("ads"),
    query: {
      fields:
        "id,campaign_id,adset_id,name,effective_status,creative{id,name,title,body,object_type,object_story_spec,asset_feed_spec,url_tags,thumbnail_url}",
      effective_status: JSON.stringify(AD_STATUSES),
    },
    row: adSchema,
  };
  return [
    definePull({
      name: "campaigns",
      state: campaignListState,
      begin: () => ({ ...firstPage(), listed: [] }),
      resume: ({ listed }) => {
        for (const campaignId of listed) known.add(campaignId);
      },
      page: async ({ listed, ...at }) => {
        const { rows, state, done } = await listPage(campaignList, at);
        const found = rows.map((row) => row.id);
        for (const campaignId of found) known.add(campaignId);
        return {
          pulled: [{ stream: "campaigns", records: latest(rows) }],
          state: { ...state, listed: [...listed, ...found] },
          done,
        };
      },
    }),
    definePull({
      name: "ads",
      state: listState,
      begin: firstPage,
      page: async (at) => {
        const { rows, state, done } = await listPage(adList, at);
        const creatives = rows.flatMap((ad) => (ad.creative === null ? [] : [ad.creative]));
        const ads = rows.map((ad) => ({ ...ad, creative: ad.creative === null ? null : { id: ad.creative.id } }));
        return {
          pulled: [
            { stream: "ad_creatives", records: latest(creatives) },
            { stream: "ads", records: latest(ads) },
          ],
          state,
          done,
        };
      },
    }),
    dayPull({
      name: "ads_insights",
      today: input.today,
      step: INSIGHT_DAYS,
      read: async (window, next) => {
        const { data } = await client.get({
          path: edge("insights"),
          query: {
            level: "ad",
            time_increment: "1",
            time_range: JSON.stringify(window),
            filtering: EVERY_AD,
            fields: "campaign_id,campaign_name,adset_id,ad_id,spend,impressions,reach,clicks,actions,action_values",
            use_unified_attribution_setting: "true",
            limit: String(INSIGHT_PAGE),
            ...(next === null ? {} : { after: next }),
          },
          schema: listOf(insightSchema),
        });
        return {
          next: nextOf(data),
          pulled: [
            { stream: "campaigns", records: latest(await unlisted(data.data)) },
            {
              stream: "ads_insights",
              records: data.data.map((row) => ({
                key: `${row.ad_id}|${row.date_start}`,
                data: storedInsightSchema.parse(row),
              })),
            },
          ],
        };
      },
    }),
  ];
}

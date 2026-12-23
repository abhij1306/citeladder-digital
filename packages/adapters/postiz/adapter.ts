import { addDays, LIMITS, clientEnvName } from "@citeladder/core";
import {
  blankToNull,
  engineHttp,
  HttpError,
  health,
  parseBaseUrl,
  requestJson,
  type Adapter,
  type EngineHttp,
  type HttpSettings,
  type WriteResult,
} from "../kit/index.ts";
import {
  connectedResponseSchema,
  postAnalyticsResponseSchema,
  postsResponseSchema,
  statusResponseSchema,
  type PostizMetric,
  type PostizPost,
  type PostizState,
} from "./schemas.ts";

export type PostizConfig = {
  readonly http: EngineHttp;
  readonly now: () => Date;
};

export type SocialStats =
  | { readonly kind: "measured"; readonly reach: number | null; readonly clicks: number | null }
  | { readonly kind: "not_fetched" };

export type SocialPostRecord = {
  readonly kind: "post";
  readonly postId: string;
  readonly channel: string;
  readonly state: PostizState;
  readonly scheduledAt: string;
  readonly publishedAt: string | null;
  readonly stats: SocialStats;
};

export const POSTIZ_API_PATH = "api/public/v1";
export const ANALYTICS_DAYS = "30";
const DAY_MS = 86_400_000;
const REACH_LABELS = ["reach", "impressions", "views"] as const;
const CLICK_LABEL = /click/i;
const RATE_LIMITED = 429;

export function withSlash(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

export function postizHttpFromEnv(
  env: NodeJS.ProcessEnv,
  input: { readonly clientSlug: string; readonly settings: HttpSettings },
): EngineHttp | null {
  const baseUrl = blankToNull(env["POSTIZ_BASE_URL"]);
  const key = blankToNull(env[clientEnvName({ prefix: "POSTIZ_API_KEY", clientSlug: input.clientSlug })]);
  if (baseUrl === null || key === null) return null;
  const root = parseBaseUrl("POSTIZ_BASE_URL", baseUrl);
  return engineHttp(
    {
      engine: "postiz",
      baseUrl: new URL(POSTIZ_API_PATH, withSlash(root)).toString(),
      headers: { authorization: key },
    },
    input.settings,
  );
}

async function listPosts(cfg: PostizConfig, range: { readonly from: Date; readonly to: Date }) {
  const response = await requestJson(cfg.http, {
    method: "GET",
    path: "/posts",
    query: [
      ["startDate", range.from.toISOString()],
      ["endDate", range.to.toISOString()],
    ],
    schema: postsResponseSchema,
  });
  return response.posts;
}

function metricValue(metric: PostizMetric): number | null {
  const value = metric.total ?? metric.data.reduce((sum, point) => sum + point.total, 0);
  return Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

export function socialStats(metrics: readonly PostizMetric[]): SocialStats {
  const byLabel = new Map(metrics.map((metric) => [metric.label.toLowerCase(), metric]));
  const reach = REACH_LABELS.map((label) => byLabel.get(label)).find((metric) => metric !== undefined);
  const clicks = metrics.find((metric) => CLICK_LABEL.test(metric.label));
  return {
    kind: "measured",
    reach: reach === undefined ? null : metricValue(reach),
    clicks: clicks === undefined ? null : metricValue(clicks),
  };
}

const NOT_FETCHED: SocialStats = { kind: "not_fetched" };
type FetchedStats = SocialStats | { readonly kind: "rate_limited" };

async function postStats(cfg: PostizConfig, postId: string): Promise<FetchedStats> {
  try {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: `/analytics/post/${encodeURIComponent(postId)}`,
      query: [["date", ANALYTICS_DAYS]],
      schema: postAnalyticsResponseSchema,
    });
    return Array.isArray(response) && response.length > 0 ? socialStats(response) : NOT_FETCHED;
  } catch (error) {
    if (!(error instanceof HttpError) || error.status !== RATE_LIMITED) throw error;
    cfg.http.logger.warn("postiz analytics rate limited; remaining posts keep their stats", { postId });
    return { kind: "rate_limited" };
  }
}

function measuredFirst(posts: readonly PostizPost[], since: Date): Set<string> {
  return new Set(
    posts
      .filter((post) => post.state === "PUBLISHED" && Date.parse(post.publishDate) >= since.getTime())
      .toSorted((a, b) => Date.parse(b.publishDate) - Date.parse(a.publishDate))
      .slice(0, LIMITS.socialAnalyticsPerPull)
      .map((post) => post.id),
  );
}

async function statsInOrder(cfg: PostizConfig, ids: ReadonlySet<string>): Promise<Map<string, SocialStats>> {
  const stats = new Map<string, SocialStats>();
  const next = async (remaining: readonly string[]): Promise<Map<string, SocialStats>> => {
    const [id, ...rest] = remaining;
    if (id === undefined) return stats;
    const fetched = await postStats(cfg, id);
    if (fetched.kind === "rate_limited") return stats;
    stats.set(id, fetched);
    return next(rest);
  };
  return next([...ids]);
}

async function* pull(cfg: PostizConfig, since: Date): AsyncGenerator<SocialPostRecord> {
  const to = new Date(cfg.now().getTime() + LIMITS.socialHorizonDays * DAY_MS);
  const posts = await listPosts(cfg, { from: since, to });
  const stats = await statsInOrder(cfg, measuredFirst(posts, since));
  for (const post of posts) {
    yield {
      kind: "post",
      postId: post.id,
      channel: post.integration.providerIdentifier,
      state: post.state,
      scheduledAt: post.publishDate,
      publishedAt: post.state === "PUBLISHED" ? post.publishDate : null,
      stats: stats.get(post.id) ?? NOT_FETCHED,
    };
  }
}

export type PostChange = { readonly postId: string; readonly publishDate: Date; readonly idempotencyKey: string };

type Found = { readonly kind: "found"; readonly post: PostizPost } | Extract<WriteResult, { kind: "drifted" }>;

async function currentPost(cfg: PostizConfig, change: PostChange): Promise<Found> {
  const day = change.publishDate.toISOString().slice(0, 10);
  const posts = await listPosts(cfg, {
    from: new Date(`${addDays(day, -1)}T00:00:00.000Z`),
    to: new Date(`${addDays(day, 2)}T00:00:00.000Z`),
  });
  const post = posts.find((row) => row.id === change.postId);
  if (post === undefined) return { kind: "drifted", note: `post ${change.postId} is no longer in Postiz at that date` };
  if (Date.parse(post.publishDate) !== change.publishDate.getTime()) {
    return { kind: "drifted", note: `post ${post.id} moved to ${post.publishDate}` };
  }
  return { kind: "found", post };
}

async function setStatus(
  cfg: PostizConfig,
  input: { readonly change: PostChange; readonly status: "draft" | "schedule" },
) {
  await requestJson(cfg.http, {
    method: "PUT",
    path: `/posts/${encodeURIComponent(input.change.postId)}/status`,
    body: { status: input.status },
    idempotencyKey: input.change.idempotencyKey,
    schema: statusResponseSchema,
  });
}

export async function schedulePost(cfg: PostizConfig, change: PostChange): Promise<WriteResult> {
  const found = await currentPost(cfg, change);
  if (found.kind !== "found") return found;
  const { post } = found;
  if (post.state === "QUEUE") return { kind: "unchanged", ref: post.id };
  if (post.state !== "DRAFT") return { kind: "drifted", note: `post ${post.id} is ${post.state}, expected DRAFT` };
  if (change.publishDate.getTime() <= cfg.now().getTime()) {
    return { kind: "drifted", note: `post ${post.id} publish time has passed; move it in Postiz first` };
  }
  await setStatus(cfg, { change, status: "schedule" });
  return { kind: "applied", ref: post.id };
}

export async function pausePost(cfg: PostizConfig, change: PostChange): Promise<WriteResult> {
  const found = await currentPost(cfg, change);
  if (found.kind !== "found") return found;
  const { post } = found;
  if (post.state === "DRAFT") return { kind: "unchanged", ref: post.id };
  if (post.state !== "QUEUE") return { kind: "drifted", note: `post ${post.id} is ${post.state}, expected QUEUE` };
  await setStatus(cfg, { change, status: "draft" });
  return { kind: "applied", ref: post.id };
}

export const postiz: Adapter<PostizConfig, SocialPostRecord> = {
  kind: "postiz",
  health: (cfg) =>
    health(cfg.http, async () => {
      await requestJson(cfg.http, { method: "GET", path: "/is-connected", schema: connectedResponseSchema });
      return "postiz healthy";
    }),
  pull,
};

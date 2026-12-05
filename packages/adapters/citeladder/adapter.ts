import { localDateSchema } from "@citeladder/core";
import { z } from "zod";
import {
  blankToNull,
  engineHttp,
  health,
  isNotFound,
  parseBaseUrl,
  requestJson,
  type EngineHttp,
  type HealthResult,
  type HttpSettings,
} from "../kit/index.ts";

export type CiteladderConfig = { readonly http: EngineHttp; readonly projectId: string };

const rate = z.number().min(0).max(1);

const visibilitySchema = z.object({
  project_id: z.string(),
  run_id: z.string(),
  week: localDateSchema,
  topics: z.array(
    z.object({
      topic: z.string().min(1),
      mention_rate: rate,
      owned_citation_rate: rate,
      top_competitor: z.string().nullable(),
      competitor_rate: rate.nullable(),
    }),
  ),
});

export type TopicVisibility = {
  readonly topic: string;
  readonly mentionRate: number;
  readonly ownedCitationRate: number;
  readonly topCompetitor: string | null;
  readonly competitorRate: number | null;
};

export type VisibilityRun = {
  readonly runId: string;
  readonly week: string;
  readonly topics: readonly TopicVisibility[];
};

export function citeladderHttpFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): EngineHttp | null {
  const baseUrl = blankToNull(env["CITELADDER_API_BASE"]);
  const token = blankToNull(env["CITELADDER_API_TOKEN"]);
  if (baseUrl === null || token === null) return null;
  return engineHttp(
    {
      engine: "citeladder",
      baseUrl: parseBaseUrl("CITELADDER_API_BASE", baseUrl),
      headers: { authorization: `Bearer ${token}` },
    },
    settings,
  );
}

function projectPath(cfg: CiteladderConfig): string {
  return `/v1/projects/${encodeURIComponent(cfg.projectId)}/visibility`;
}

export async function visibilityRun(cfg: CiteladderConfig, week: string | null): Promise<VisibilityRun | null> {
  try {
    const response = await requestJson(cfg.http, {
      method: "GET",
      path: projectPath(cfg),
      query: week === null ? [] : [["week", week]],
      schema: visibilitySchema,
    });
    return {
      runId: response.run_id,
      week: response.week,
      topics: response.topics.map((topic) => ({
        topic: topic.topic,
        mentionRate: topic.mention_rate,
        ownedCitationRate: topic.owned_citation_rate,
        topCompetitor: topic.top_competitor,
        competitorRate: topic.competitor_rate,
      })),
    };
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}

export function citeladderHealth(cfg: CiteladderConfig): Promise<HealthResult> {
  return health(cfg.http, async () => {
    const run = await visibilityRun(cfg, null);
    if (run === null) throw new Error(`CiteLadder project ${cfg.projectId} is unknown or has no completed run yet`);
    return `project ${cfg.projectId}: latest run ${run.week}`;
  });
}

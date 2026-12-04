import { Hono, type Context } from "hono";
import type { MockDataset } from "../dataset.ts";
import { hasBearer, type Platform } from "../platform.ts";
import type { MockStore } from "../store.ts";

type Run = MockDataset["citeladder"]["runs"][number];

export const citeladderPlatform: Platform = {
  prefix: "/citeladder",
  authorized: hasBearer,
  error: (status, message) => ({ error: { code: status, message } }),
};

function selectRun(c: Context, store: MockStore): Run | Response {
  const data = store.state().data;
  if (c.req.param("projectId") !== data.accounts.citeladderProjectId) {
    return c.json(citeladderPlatform.error(404, "Project not found"), 404);
  }
  const week = c.req.query("week");
  const runs = data.citeladder.runs.toSorted((a, b) => b.week.localeCompare(a.week));
  const run = week === undefined ? runs[0] : runs.find((entry) => entry.week === week);
  return run ?? c.json(citeladderPlatform.error(404, "No completed run for this week"), 404);
}

function header(run: Run, projectId: string) {
  return { project_id: projectId, run_id: run.runId, week: run.week };
}

export function citeladderRoutes(store: MockStore) {
  const app = new Hono();

  app.get("/v1/projects/:projectId/visibility", (c) => {
    const run = selectRun(c, store);
    if (run instanceof Response) return run;
    return c.json({
      ...header(run, c.req.param("projectId")),
      topics: run.topics.map((topic) => ({
        topic: topic.topic,
        mention_rate: topic.mentionRate,
        owned_citation_rate: topic.ownedCitationRate,
        top_competitor: topic.topCompetitor,
        competitor_rate: topic.competitorRate,
      })),
    });
  });

  app.get("/v1/projects/:projectId/sources", (c) => {
    const run = selectRun(c, store);
    if (run instanceof Response) return run;
    const topic = c.req.query("topic");
    return c.json({
      ...header(run, c.req.param("projectId")),
      sources: run.sources
        .filter((source) => topic === undefined || source.topic === topic)
        .map((source) => ({
          topic: source.topic,
          url: source.url,
          domain: source.domain,
          owned: source.owned,
          citations: source.citations,
        })),
    });
  });

  app.get("/v1/projects/:projectId/objections", (c) => {
    const run = selectRun(c, store);
    if (run instanceof Response) return run;
    return c.json({
      ...header(run, c.req.param("projectId")),
      objections: run.objections.map((objection) => ({
        objection: objection.objection,
        pages: objection.pages,
        example_urls: objection.exampleUrls,
      })),
    });
  });

  return app;
}

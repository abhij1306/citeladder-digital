import { engineHttp, isNotFound, parseBaseUrl, requestJson, type EngineHttp } from "@citeladder/adapters/kit";
import { cappedRows, LIMITS, clientEnvName } from "@citeladder/core";
import { z } from "zod";
import { definePlatform, requireSettings, NoDataError, type ConnectContext } from "./host.ts";
import type { Settings } from "./settings.ts";

export type CiteladderTarget = { readonly projectId: string; readonly http: EngineHttp };

const runHeader = z.object({ run_id: z.string(), week: z.string() });
const visibilitySchema = runHeader.extend({
  topics: z.array(
    z.object({
      topic: z.string(),
      mention_rate: z.number().nullable(),
      owned_citation_rate: z.number().nullable(),
      top_competitor: z.string().nullable(),
      competitor_rate: z.number().nullable(),
    }),
  ),
});
const sourcesSchema = runHeader.extend({
  sources: z.array(
    z.object({ topic: z.string(), url: z.string(), domain: z.string(), owned: z.boolean(), citations: z.number() }),
  ),
});
const objectionsSchema = runHeader.extend({
  objections: z.array(z.object({ objection: z.string(), pages: z.number(), example_urls: z.array(z.string()) })),
});

function connect(env: Settings, context: ConnectContext) {
  const project = clientEnvName({ prefix: "CITELADDER_PROJECT_ID", clientSlug: context.clientId });
  const settings = requireSettings({
    CITELADDER_API_BASE: env["CITELADDER_API_BASE"],
    CITELADDER_API_TOKEN: env["CITELADDER_API_TOKEN"],
    [project]: env[project],
  });
  if (settings.missing.length > 0) return { kind: "not_connected" as const, missing: settings.missing };
  const http = engineHttp(
    {
      engine: "citeladder",
      baseUrl: parseBaseUrl("CITELADDER_API_BASE", settings.value("CITELADDER_API_BASE")),
      headers: { authorization: `Bearer ${settings.value("CITELADDER_API_TOKEN")}` },
    },
    context.http,
  );
  return { kind: "connected" as const, target: { projectId: settings.value(project), http } };
}

async function read<T>(
  target: CiteladderTarget,
  input: {
    readonly edge: string;
    readonly query: readonly (readonly [string, string | undefined])[];
    readonly schema: z.ZodType<T>;
  },
): Promise<T> {
  const query = input.query.flatMap(([key, value]) => (value === undefined ? [] : [[key, value] as const]));
  try {
    return await requestJson(target.http, {
      method: "GET",
      path: `/v1/projects/${encodeURIComponent(target.projectId)}/${input.edge}`,
      query,
      schema: input.schema,
    });
  } catch (error) {
    if (!isNotFound(error)) throw error;
    const week = input.query.find(([key]) => key === "week")?.[1];
    throw new NoDataError(week === undefined ? "no completed CiteLadder run" : `no CiteLadder run for week ${week}`);
  }
}

export const citeladderPlatform = definePlatform<CiteladderTarget>({
  kind: "citeladder",
  label: "CiteLadder",
  connect,
  register: (register) => {
    register("citeladder.visibility", async (target, input) => {
      const run = await read(target, { edge: "visibility", query: [["week", input.week]], schema: visibilitySchema });
      const page = cappedRows(run.topics, input.limit);
      return {
        run_id: run.run_id,
        week: run.week,
        topics: page.rows,
        total_rows: page.total_rows,
        truncated: page.truncated,
      };
    });

    register("citeladder.sources", async (target, input) => {
      const run = await read(target, {
        edge: "sources",
        query: [
          ["week", input.week],
          ["topic", input.topic],
        ],
        schema: sourcesSchema,
      });
      const page = cappedRows(
        run.sources.toSorted((a, b) => b.citations - a.citations),
        input.limit,
      );
      return {
        run_id: run.run_id,
        week: run.week,
        sources: page.rows,
        total_rows: page.total_rows,
        truncated: page.truncated,
      };
    });

    register("citeladder.objections", async (target, input) => {
      const run = await read(target, { edge: "objections", query: [["week", input.week]], schema: objectionsSchema });
      const objections = run.objections.map((objection) => ({
        ...objection,
        example_urls: objection.example_urls.slice(0, LIMITS.toolRows),
      }));
      const page = cappedRows(objections, input.limit);
      return {
        run_id: run.run_id,
        week: run.week,
        objections: page.rows,
        total_rows: page.total_rows,
        truncated: page.truncated,
      };
    });
  },
});

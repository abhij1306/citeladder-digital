import { rulesTagger, type AgentRuntime } from "@citeladder/agent-runtime";
import { createLogger, DEFAULT_INR_PER_USD } from "@citeladder/core";
import { createClient } from "@citeladder/db";
import { createTestDatabase, type TestDatabase } from "@citeladder/db/testing";
import { airbyteStreams, demoData } from "@citeladder/mocks-server/airbyte";
import { createFixtureIngestor } from "@citeladder/ingest";
import { NO_TEAM } from "./alerts/jobs.ts";
import { NO_TARGETS } from "./actions/targets.ts";
import type { AgentDeps } from "./agents/run.ts";
import { NOT_CONFIGURED } from "./configured.ts";
import { NO_CRM_SOCIAL } from "./crm-social.ts";
import { runJob, type JobDeps, type JobName } from "./jobs.ts";
import { chainedJobId } from "./queues.ts";
import { NO_PROBE } from "./writers/connections.ts";

export const TEST_CONTACT_SECRET = "test-only-contact-key-secret";
export const TEST_NOW = new Date("2026-12-04T06:30:00Z");

const UNUSED_RUNTIME: AgentRuntime = {
  kind: "fake",
  runCheck: () => Promise.reject(new Error("no agent runtime in this test")),
  runSkill: () => Promise.reject(new Error("no agent runtime in this test")),
  runWriter: () => Promise.reject(new Error("no agent runtime in this test")),
};

export const NO_AGENTS: AgentDeps = {
  runtime: UNUSED_RUNTIME,
  catalog: new Map(),
  skills: new Map(),
  inrPerUsd: DEFAULT_INR_PER_USD,
  toolUrls: {
    warehouse: "http://127.0.0.1:9/mcp",
    actions: "http://127.0.0.1:9/mcp",
    google_ads: "http://127.0.0.1:9/mcp",
    meta_ads: "http://127.0.0.1:9/mcp",
    ga4: "http://127.0.0.1:9/mcp",
    citeladder: "http://127.0.0.1:9/mcp",
  },
  staleAfterMs: 60_000,
};

export type DemoClient = { readonly database: TestDatabase; readonly clientId: string };

export async function createDemoClient(adminUrl: string): Promise<DemoClient> {
  const database = await createTestDatabase(adminUrl);
  const clientId = `${database.prefix}_demo`;
  await createClient(database.db, { client: { slug: clientId, name: "Demo Home Textiles" }, actor: "test" });
  return { database, clientId };
}

export function demoDeps(demo: DemoClient, agents: AgentDeps = NO_AGENTS): Omit<JobDeps, "enqueue" | "followUp"> {
  const fixtureFor = (clientId: string) => (clientId === demo.clientId ? demoData() : null);
  return {
    db: demo.database.db,
    ingestor: createFixtureIngestor(demo.database.db, (clientId, source) => {
      const data = fixtureFor(clientId);
      return data === null ? null : airbyteStreams(data, source);
    }),
    tracking: { kind: "fixture" },
    direct: null,
    agents,
    tagger: rulesTagger,
    engineFixtures: fixtureFor,
    messagingSources: () => [],
    crmSocialSources: () => NO_CRM_SOCIAL,
    executionTargets: () => NO_TARGETS,
    writers: {
      connectionProbe: NO_PROBE,
      citeladder: null,
      competitorPulls: () => Promise.resolve([]),
      saveCompetitorImage: () => Promise.reject(new Error("no image store")),
      amazonSp: () => null,
      ga4: () => NOT_CONFIGURED,
    },
    team: NO_TEAM,
    contactKeySecret: TEST_CONTACT_SECRET,
    logger: createLogger("worker-test", () => undefined),
    now: () => TEST_NOW,
  };
}

export function inlineDeps(base: Omit<JobDeps, "enqueue" | "followUp">): JobDeps {
  const deps: JobDeps = {
    ...base,
    enqueue: async (name, input) => {
      await runJob(deps, {
        name,
        id: chainedJobId(name, input),
        payload: { clientId: input.clientId, rematchAll: input.rematchAll },
        retried: false,
      });
    },
    followUp: async (job) => {
      await runJob(deps, { name: job.name, id: job.jobId, payload: job.payload, retried: false });
    },
  };
  return deps;
}

type PlannedJob = { readonly name: JobName; readonly rematchAll: boolean };

async function runInTurn(deps: JobDeps, clientId: string, jobs: readonly PlannedJob[]): Promise<void> {
  await jobs.reduce<Promise<unknown>>(
    (previous, { name, rematchAll }) =>
      previous.then(() =>
        runJob(deps, { name, id: `${name}-inline`, payload: { clientId, rematchAll }, retried: false }),
      ),
    Promise.resolve(),
  );
}

export async function runInline(
  demo: DemoClient,
  input: { readonly names: readonly JobName[]; readonly agents?: AgentDeps },
): Promise<void> {
  await runInTurn(
    inlineDeps(demoDeps(demo, input.agents)),
    demo.clientId,
    input.names.map((name) => ({ name, rematchAll: false })),
  );
}

export async function seedOnce(
  demo: DemoClient,
  sources: readonly ("ingest_shopify" | "ingest_ads" | "pull_engines")[],
): Promise<void> {
  const unchained: JobDeps = {
    ...demoDeps(demo),
    enqueue: () => Promise.resolve(),
    followUp: () => Promise.resolve(),
  };
  const names: readonly JobName[] = [...sources, "refresh", "match_orders", "update_segments", "attribute_flows"];
  await runInTurn(
    unchained,
    demo.clientId,
    names.map((name) => ({ name, rematchAll: name === "match_orders" })),
  );
}

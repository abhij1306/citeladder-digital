import type { AddressInfo } from "node:net";
import { createActionsServer, loadMeasurementQueryIds } from "@citeladder/actions-mcp";
import { assetStoreFromEnv } from "@citeladder/adapters/asset-store";
import { citeladderHttpFromEnv, visibilityRun } from "@citeladder/adapters/citeladder";
import { createFakeRuntime, rulesTagger } from "@citeladder/agent-runtime";
import {
  catalogFakeScripts,
  catalogSkillScripts,
  isDemoRun,
  loadCatalog,
  loadSkillCatalog,
  MEASUREMENT_QUERIES_DIR,
  skillRows,
} from "@citeladder/agents";
import {
  createLogger,
  DEMO_CLIENT_SLUG,
  DEMO_DATA_END,
  DEMO_LEAD_CLIENT_SLUG,
  inrPerUsdFromEnv,
  type AirbyteSource,
} from "@citeladder/core";
import { connect, databaseUrlFromEnv, schema, syncSkills } from "@citeladder/db";
import { createFixtureIngestor } from "@citeladder/ingest";
import { listenMcp } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { airbyteStreams, demoData } from "@citeladder/mocks-server/airbyte";
import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { generateMarketplaceDemo } from "@citeladder/mocks-server/marketplaces";
import { createWarehouse, createWarehouseServer } from "@citeladder/warehouse-mcp";
import { serve, type ServerType } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import { z } from "zod";
import { executionTargetsFromEnv, NO_TARGETS, type ExecutionTargetSource } from "../actions/targets.ts";
import { NO_TEAM } from "../alerts/jobs.ts";
import type { AgentDeps } from "../agents/run.ts";
import { NO_CRM_SOCIAL } from "../crm-social.ts";
import { seedDemoCompetitors } from "../demo/competitors.ts";
import { seedDemoCreators } from "../demo/creators.ts";
import { DEMO_GOALS, DEMO_LEAD_GOALS, seedDemoGoals } from "../demo/goals.ts";
import { seedDemoLeads } from "../demo/leads.ts";
import { seedDemoPlan } from "../demo/plan.ts";
import { seedDemoMarketplaces } from "../demo/marketplaces.ts";
import { seedDemoPageAudits } from "../demo/page-audits.ts";
import { seedDemoPageTests } from "../demo/page-tests.ts";
import { MISSING_CLIENT, runJob, type JobDeps, type JobName, type WriterSources } from "../jobs.ts";
import { NO_PROBE } from "../writers/connections.ts";
import { ga4ConnectFromEnv } from "../writers/sources.ts";

const DEMO_ONLY_SECRET = "demo-fixture-contact-key-secret";
const DEMO_CONNECTIONS = [
  { kind: "shopify", externalRef: "demo-home-textiles.myshopify.com", method: "airbyte", scopes: ["read"] },
  { kind: "google_ads", externalRef: "123-456-7890", method: "airbyte+mcp", scopes: ["read", "assets"] },
  { kind: "meta_ads", externalRef: "act_1234567890", method: "airbyte+mcp", scopes: ["read", "manage"] },
  { kind: "ga4", externalRef: "properties/300000001", method: "mcp", scopes: ["read"] },
  { kind: "citeladder", externalRef: "demo_home_textiles", method: "mcp", scopes: ["read"] },
  { kind: "whatsapp", externalRef: "demo-waba", method: "engine", scopes: ["send_templates"] },
  { kind: "listmonk", externalRef: "client:demo_home_textiles", method: "engine", scopes: ["send"] },
  { kind: "postiz", externalRef: "demo-organisation", method: "engine", scopes: ["publish"] },
] as const satisfies readonly Omit<typeof schema.connections.$inferInsert, "clientId">[];
const LOAD_JOBS: readonly JobName[] = [
  "ingest_shopify",
  "ingest_ads",
  "pull_engines",
  "pull_citeladder",
  "pull_ga4",
  "refresh",
  "update_segments",
  "attribute_flows",
];
const CHECK_JOBS: readonly JobName[] = ["match_orders"];
const DEMO_CLOCK_JOBS: ReadonlySet<JobName> = new Set(["attribute_flows", "pull_ga4", "evaluate_alerts"]);
const HOST = "127.0.0.1";
const AGENT_RUN_LIMIT_MS = 10 * 60_000;

const configuredSecret = process.env["CONTACT_KEY_SECRET"]?.trim();
const secret = z
  .string()
  .min(16)
  .default(DEMO_ONLY_SECRET)
  .parse(configuredSecret === "" ? undefined : configuredSecret);
const logger = createLogger("worker:seed-demo");
const databaseUrl = databaseUrlFromEnv();
const { db, close } = connect(databaseUrl);
const fixtureFor = (clientId: string) => (clientId === DEMO_CLIENT_SLUG ? demoData() : null);
const streamsFor = (clientId: string, source: AirbyteSource) => {
  const data = fixtureFor(clientId);
  return data === null ? null : airbyteStreams(data, source);
};
const runSecret = randomBytes(32).toString("hex");

function origin(server: ServerType): string {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("MCP server is not listening");
  return `http://${HOST}:${(address satisfies AddressInfo).port}`;
}

function stop(server: ServerType): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

type Closers = (() => Promise<void>)[];

async function listenMocks(closers: Closers): Promise<string> {
  const mocksApp = createApp();
  const scenario = await mocksApp.request("/_admin/scenario/demo", { method: "POST" });
  if (!scenario.ok) throw new Error(`mocks scenario switch answered ${scenario.status}`);
  const mocks = await new Promise<ServerType>((resolve) => {
    const server = serve({ fetch: mocksApp.fetch, port: 0, hostname: HOST }, () => resolve(server));
  });
  closers.push(() => stop(mocks));
  return origin(mocks);
}

async function localAgents(closers: Closers, mocksOrigin: string): Promise<AgentDeps> {
  const warehouse = createWarehouse({ url: databaseUrl, logger });
  closers.push(() => warehouse.close());
  const [queryIds, catalog, skills] = await Promise.all([
    loadMeasurementQueryIds(MEASUREMENT_QUERIES_DIR),
    loadCatalog(),
    loadSkillCatalog(),
  ]);
  await syncSkills(db, skillRows(skills));
  const listen = async (factory: Parameters<typeof listenMcp>[0]["factory"]) => {
    const server = await listenMcp({ secret: runSecret, logger, port: 0, host: HOST, factory });
    closers.push(() => stop(server));
    return `${origin(server)}/mcp`;
  };
  const actions = await listen((run) => createActionsServer({ db, queryIds }, run));
  const warehouseUrl = await listen((run) => createWarehouseServer(warehouse, run));
  return {
    runtime: createFakeRuntime({
      secret: runSecret,
      scripts: catalogFakeScripts(catalog, isDemoRun),
      skillScripts: catalogSkillScripts(skills, (clientId) => clientId === DEMO_CLIENT_SLUG),
    }),
    catalog,
    skills,
    inrPerUsd: inrPerUsdFromEnv(process.env),
    staleAfterMs: AGENT_RUN_LIMIT_MS,
    toolUrls: {
      actions,
      warehouse: warehouseUrl,
      google_ads: `${mocksOrigin}/mcp/google-ads`,
      meta_ads: `${mocksOrigin}/mcp/meta-ads`,
      ga4: `${mocksOrigin}/mcp/ga4`,
      citeladder: `${mocksOrigin}/mcp/citeladder`,
    },
  };
}

type SeedOptions = { readonly now: () => Date; readonly targets: ExecutionTargetSource };

const INLINE_FOLLOW_UPS: ReadonlySet<JobName> = new Set(["agent_run", "execute_action", "measure_action"]);

function demoGa4Settings(mocksOrigin: string) {
  const suffix = DEMO_CLIENT_SLUG.toUpperCase();
  return {
    GA4_API_BASE: `${mocksOrigin}/ga4/v1beta`,
    GOOGLE_OAUTH_TOKEN_URL: `${mocksOrigin}/google/oauth2/token`,
    GA4_CLIENT_ID: "demo-mock",
    GA4_CLIENT_SECRET: "demo-mock",
    [`GA4_PROPERTY_ID_${suffix}`]: "300000001",
    [`GA4_REFRESH_TOKEN_${suffix}`]: "demo-mock",
  };
}

function demoWriters(mocksOrigin: string): WriterSources {
  const http = citeladderHttpFromEnv(
    { CITELADDER_API_BASE: `${mocksOrigin}/citeladder`, CITELADDER_API_TOKEN: "demo-mock-token" },
    { fetch, logger },
  );
  return {
    connectionProbe: NO_PROBE,
    citeladder: http === null ? null : ({ projectId, week }) => visibilityRun({ http, projectId }, week),
    competitorPulls: () => Promise.resolve([]),
    saveCompetitorImage: () => Promise.reject(new Error("no image store")),
    amazonSp: () => null,
    ga4: ga4ConnectFromEnv(demoGa4Settings(mocksOrigin), { fetch, logger, now: () => DEMO_DATA_END }),
  };
}

function seedDeps(agents: AgentDeps, options: SeedOptions & { readonly writers: WriterSources }): JobDeps {
  const deps: JobDeps = {
    db,
    ingestor: createFixtureIngestor(db, streamsFor),
    tracking: { kind: "fixture" },
    direct: null,
    agents,
    tagger: rulesTagger,
    engineFixtures: fixtureFor,
    messagingSources: () => [],
    crmSocialSources: () => NO_CRM_SOCIAL,
    executionTargets: options.targets,
    writers: options.writers,
    team: NO_TEAM,
    contactKeySecret: secret,
    enqueue: () => Promise.resolve(),
    followUp: async (job) => {
      if (INLINE_FOLLOW_UPS.has(job.name)) {
        await runJob(deps, { name: job.name, id: job.jobId, payload: job.payload, retried: false });
      }
    },
    logger,
    now: options.now,
  };
  return deps;
}

const { values: args } = parseArgs({
  options: { "skill-run": { type: "string" }, sweep: { type: "boolean" }, at: { type: "string" } },
});
const skillRunId = args["skill-run"] === undefined ? undefined : z.uuid().parse(args["skill-run"]);
if (args.at !== undefined && args.sweep !== true) throw new Error("--at needs --sweep");
const sweepAt = args.at === undefined ? null : new Date(z.iso.datetime().parse(args.at));
const now = () => sweepAt ?? new Date();
const options: SeedOptions =
  args.sweep === true
    ? { now, targets: executionTargetsFromEnv(process.env, { fetch, logger, now }) }
    : { now, targets: () => NO_TARGETS };

async function sweepDemo(deps: JobDeps) {
  const counts = await runJob(deps, {
    name: "actions_sweep",
    id: `actions_sweep--${DEMO_CLIENT_SLUG}--${now().toISOString()}`,
    payload: { clientId: DEMO_CLIENT_SLUG },
    retried: false,
  });
  logger.info("demo actions sweep finished", { clientId: DEMO_CLIENT_SLUG, ...counts });
}

async function runDemoSkill(deps: JobDeps, runId: string) {
  const counts = await runJob(deps, {
    name: "skill_run",
    id: `skill_run--${runId}`,
    payload: { clientId: DEMO_CLIENT_SLUG, skillRunId: runId },
    retried: false,
  });
  logger.info("demo skill run finished", { clientId: DEMO_CLIENT_SLUG, ...counts });
}

function runSeedJobs(deps: JobDeps, names: readonly JobName[], clientId = DEMO_CLIENT_SLUG): Promise<unknown> {
  return names.reduce<Promise<unknown>>(
    (previous, name) =>
      previous
        .then(() =>
          runJob(DEMO_CLOCK_JOBS.has(name) ? { ...deps, now: () => DEMO_DATA_END } : deps, {
            name,
            id: `${name}-seed`,
            payload: { clientId },
            retried: false,
          }),
        )
        .then((counts) => {
          if (counts["skipped"] === MISSING_CLIENT) throw new Error(`${name} skipped: ${MISSING_CLIENT}`);
        }),
    Promise.resolve(),
  );
}

async function seedDemo(deps: JobDeps) {
  const syncedAt = new Date();
  await db
    .insert(schema.connections)
    .values(
      DEMO_CONNECTIONS.map((row) => ({
        ...row,
        scopes: [...row.scopes],
        clientId: DEMO_CLIENT_SLUG,
        state: "healthy" as const,
        lastSyncAt: syncedAt,
      })),
    )
    .onConflictDoUpdate({
      target: [schema.connections.clientId, schema.connections.kind, schema.connections.externalRef],
      set: { state: "healthy", lastSyncAt: syncedAt, lastError: null },
    });
  await runSeedJobs(deps, LOAD_JOBS);
  const marketplaces = await seedDemoMarketplaces(db, {
    clientId: DEMO_CLIENT_SLUG,
    data: generateMarketplaceDemo(),
  });
  await runSeedJobs(deps, CHECK_JOBS);
  await runSeedJobs(deps, ["evaluate_alerts"]);
  const stores = { db, assets: assetStoreFromEnv(process.env, fetch) };
  const competitors = await seedDemoCompetitors(stores, { clientId: DEMO_CLIENT_SLUG, data: demoCompetitorData() });
  const creators = await seedDemoCreators(stores, { clientId: DEMO_CLIENT_SLUG, now: deps.now() });
  const goals = await seedDemoGoals(db, { clientId: DEMO_CLIENT_SLUG, goals: DEMO_GOALS });
  const plan = await seedDemoPlan(db, DEMO_CLIENT_SLUG);
  const pageTests = await seedDemoPageTests(db, DEMO_CLIENT_SLUG);
  const pageAudits = await seedDemoPageAudits(db, DEMO_CLIENT_SLUG);
  logger.info("demo client data and agent runs loaded", {
    clientId: DEMO_CLIENT_SLUG,
    goals,
    plan,
    ...competitors,
    ...creators,
    marketplaceOrders: marketplaces.orders,
    pageTests,
    pageAudits,
  });
}

async function seedLeadDemo(deps: JobDeps) {
  const counts = await seedDemoLeads(db, DEMO_LEAD_CLIENT_SLUG);
  await runSeedJobs(deps, CHECK_JOBS, DEMO_LEAD_CLIENT_SLUG);
  const goals = await seedDemoGoals(db, { clientId: DEMO_LEAD_CLIENT_SLUG, goals: DEMO_LEAD_GOALS });
  logger.info("lead generation demo client loaded", { clientId: DEMO_LEAD_CLIENT_SLUG, goals, ...counts });
}

const closers: Closers = [];
try {
  const mocksOrigin = await listenMocks(closers);
  const deps = seedDeps(await localAgents(closers, mocksOrigin), { ...options, writers: demoWriters(mocksOrigin) });
  if (skillRunId !== undefined) {
    await runDemoSkill(deps, skillRunId);
  } else if (args.sweep === true) {
    await sweepDemo(deps);
  } else {
    await seedDemo(deps);
    await seedLeadDemo(deps);
  }
} catch (error) {
  logger.error("demo seed failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await Promise.allSettled(closers.map((closeOne) => closeOne()));
  await close();
}

import type { AddressInfo } from "node:net";
import { createActionsServer, loadMeasurementQueryIds } from "@citeladder/actions-mcp";
import { createFakeRuntime } from "@citeladder/agent-runtime";
import { catalogFakeScripts, loadCatalog, MEASUREMENT_QUERIES_DIR } from "@citeladder/agents";
import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, databaseUrlFromEnv } from "@citeladder/db";
import { createFixtureIngestor } from "@citeladder/ingest";
import { listenMcp } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { createWarehouse, createWarehouseServer } from "@citeladder/warehouse-mcp";
import { serve, type ServerType } from "@hono/node-server";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { AgentDeps } from "../agents/run.ts";
import { NO_CRM_SOCIAL } from "../crm-social.ts";
import { MISSING_CLIENT, runJob, type JobDeps, type JobName } from "../jobs.ts";

const DEMO_ONLY_SECRET = "demo-fixture-contact-key-secret";
const SEED_JOBS: readonly JobName[] = ["ingest_shopify", "ingest_ads", "pull_engines", "refresh", "match_orders"];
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
const runSecret = randomBytes(32).toString("hex");

function origin(server: ServerType): string {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("MCP server is not listening");
  return `http://${HOST}:${(address satisfies AddressInfo).port}`;
}

function stop(server: ServerType): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function localAgents(): Promise<{ readonly agents: AgentDeps; readonly shutdown: () => Promise<void> }> {
  const warehouse = createWarehouse({ url: databaseUrl, logger });
  const queryIds = await loadMeasurementQueryIds(MEASUREMENT_QUERIES_DIR);
  const mocksApp = createApp();
  await mocksApp.request("/_admin/scenario/demo", { method: "POST" });
  const mocks = await new Promise<ServerType>((resolve) => {
    const server = serve({ fetch: mocksApp.fetch, port: 0, hostname: HOST }, () => resolve(server));
  });
  const [actions, warehouseServer] = await Promise.all([
    listenMcp({
      secret: runSecret,
      logger,
      port: 0,
      host: HOST,
      factory: (run) => createActionsServer({ db, queryIds }, run),
    }),
    listenMcp({
      secret: runSecret,
      logger,
      port: 0,
      host: HOST,
      factory: (run) => createWarehouseServer(warehouse, run),
    }),
  ]);
  const catalog = await loadCatalog();
  const mocksOrigin = origin(mocks);
  return {
    agents: {
      runtime: createFakeRuntime({
        secret: runSecret,
        scripts: catalogFakeScripts(catalog, (clientId) => clientId === DEMO_CLIENT_SLUG),
      }),
      catalog,
      staleAfterMs: AGENT_RUN_LIMIT_MS,
      toolUrls: {
        actions: `${origin(actions)}/mcp`,
        warehouse: `${origin(warehouseServer)}/mcp`,
        google_ads: `${mocksOrigin}/mcp/google-ads`,
        meta_ads: `${mocksOrigin}/mcp/meta-ads`,
        ga4: `${mocksOrigin}/mcp/ga4`,
        citeladder: `${mocksOrigin}/mcp/citeladder`,
      },
    },
    shutdown: async () => {
      await Promise.all([actions, warehouseServer, mocks].map(stop));
      await warehouse.close();
    },
  };
}

const local = await localAgents();
const deps: JobDeps = {
  db,
  ingestor: createFixtureIngestor(db, fixtureFor),
  tracking: { kind: "fixture" },
  agents: local.agents,
  engineFixtures: fixtureFor,
  messagingSources: () => [],
  crmSocialSources: () => NO_CRM_SOCIAL,
  contactKeySecret: secret,
  enqueue: () => Promise.resolve(),
  followUp: async (job) => {
    if (job.name === "agent_run")
      await runJob(deps, { name: job.name, id: job.jobId, payload: job.payload, retried: false });
  },
  logger,
  now: () => new Date(),
};

try {
  await SEED_JOBS.reduce<Promise<unknown>>(
    (previous, name) =>
      previous
        .then(() => runJob(deps, { name, id: `${name}-seed`, payload: { clientId: DEMO_CLIENT_SLUG }, retried: false }))
        .then((counts) => {
          if (counts["skipped"] === MISSING_CLIENT) throw new Error(`${name} skipped: ${MISSING_CLIENT}`);
        }),
    Promise.resolve(),
  );
  logger.info("demo client data and agent runs loaded", { clientId: DEMO_CLIENT_SLUG });
} catch (error) {
  logger.error("demo seed failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await local.shutdown();
  await close();
}

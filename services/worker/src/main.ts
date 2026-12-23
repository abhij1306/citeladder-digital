import { adTaggerFromEnv, createRuntime, mcpServerUrls, runtimeEnvSchema } from "@citeladder/agent-runtime";
import {
  catalogFakeScripts,
  catalogSkillScripts,
  isDemoRun,
  loadCatalog,
  loadSkillCatalog,
  skillRows,
} from "@citeladder/agents";
import { createLogger, DEMO_CLIENT_SLUG, inrPerUsdFromEnv, isDemoClient, QUEUE_PREFIX } from "@citeladder/core";
import { connect, schema, syncSkills } from "@citeladder/db";
import { directDepsFromEnv, syncTrackingFromEnv } from "@citeladder/ingest";
import { and, eq, sql } from "drizzle-orm";
import { connectedTargets } from "./actions/targets.ts";
import { teamSendersFromEnv } from "./alerts/senders.ts";
import { adJobDepsFromEnv, createAdVisualWorker, createAdWorker, storedSecretReader } from "./ads/worker.ts";
import { configFromEnv } from "./config.ts";
import { createEngineWriteWorker, engineWriteDepsFromEnv } from "./engine-writes/worker.ts";
import { crmSocialSourcesFromEnv, messagingSourcesFromEnv } from "./engine-sources.ts";
import { listenHealth } from "./health.ts";
import { ingestModeDeps, NOT_INGESTED, seededOnlyFor } from "./ingest-mode.ts";
import { createPageAuditWorker } from "./page-audits/worker.ts";
import { boxFromEnv, withStoredSecrets } from "./secret-env.ts";
import { closeAll, createQueues, createWorkers } from "./queues.ts";
import { syncSchedules } from "./schedules.ts";
import { listenWebhookGate } from "./webhook-gate.ts";
import { writerSourcesFromEnv } from "./writers/sources.ts";

const SCHEDULE_SYNC_MS = 5 * 60_000;
const STALE_RUN_MARGIN_MS = 5 * 60_000;

const logger = createLogger("worker");
const config = configFromEnv(process.env);
const connection = connect(config.databaseUrl);
const engineEnv = await withStoredSecrets(connection.db, { env: process.env, logger });
const isDemo = (clientId: string) => clientId === DEMO_CLIENT_SLUG;
const modeDeps = ingestModeDeps(config.ingestMode, {
  messagingSources: messagingSourcesFromEnv(engineEnv, { fetch, logger, now: () => new Date() }),
  crmSocialSources: crmSocialSourcesFromEnv(engineEnv, {
    fetch,
    logger,
    now: () => new Date(),
    contactKeySecret: config.contactKeySecret,
  }),
});
const [catalog, skills] = await Promise.all([loadCatalog(), loadSkillCatalog()]);
await syncSkills(connection.db, skillRows(skills));
const runtime = createRuntime({
  env: process.env,
  logger,
  fakeScripts: catalogFakeScripts(catalog, isDemoRun),
  fakeSkillScripts: catalogSkillScripts(skills, isDemo),
});

const settings = {
  connection: { url: config.redisUrl, maxRetriesPerRequest: null },
  prefix: QUEUE_PREFIX,
  attempts: 3,
  backoffMs: 30_000,
};
const queues = createQueues(settings);
const workers = createWorkers(
  settings,
  {
    db: connection.db,
    ...modeDeps,
    tracking: syncTrackingFromEnv(process.env),
    direct: {
      access: directDepsFromEnv(process.env, {
        db: connection.db,
        box: boxFromEnv(process.env),
        fetch,
        logger,
        now: () => new Date(),
      }),
      seededOnly: seededOnlyFor(config.ingestMode),
    },
    agents: {
      runtime,
      catalog,
      skills,
      inrPerUsd: inrPerUsdFromEnv(process.env),
      toolUrls: mcpServerUrls(process.env),
      staleAfterMs: runtimeEnvSchema.parse(process.env).AGENT_MAX_RUN_SECONDS * 1_000 + STALE_RUN_MARGIN_MS,
    },
    tagger: adTaggerFromEnv(process.env),
    executionTargets: connectedTargets(connection.db, {
      env: engineEnv,
      box: boxFromEnv(process.env),
      settings: { fetch, logger, now: () => new Date() },
    }),
    writers: writerSourcesFromEnv(engineEnv, {
      db: connection.db,
      box: boxFromEnv(process.env),
      settings: { fetch, logger, now: () => new Date() },
      contactKeySecret: config.contactKeySecret,
      fixtureClient: seededOnlyFor(config.ingestMode),
    }),
    team: {
      senders: teamSendersFromEnv(engineEnv, { fetch, logger }),
      consoleUrl: config.consoleUrl,
    },
    contactKeySecret: config.contactKeySecret,
    logger,
    now: () => new Date(),
  },
  queues,
);
const adJobDeps = adJobDepsFromEnv(connection.db, { env: engineEnv, logger, runtime });
const consoleWorkers = [
  createAdWorker(settings, adJobDeps),
  createAdVisualWorker(settings, adJobDeps),
  createPageAuditWorker(settings, { db: connection.db, logger, now: () => new Date() }),
  createEngineWriteWorker(
    settings,
    engineWriteDepsFromEnv(connection.db, { env: engineEnv, logger, fetch, contactKeySecret: config.contactKeySecret }),
  ),
];
const logBullmqError = (error: Error) => logger.error("bullmq error", { error: error.message });
for (const worker of [...workers, ...consoleWorkers]) worker.on("error", logBullmqError);
for (const queue of Object.values(queues)) queue.on("error", logBullmqError);

async function syncActiveSchedules(): Promise<void> {
  const active = await connection.db
    .select({ id: schema.clients.id })
    .from(schema.clients)
    .where(eq(schema.clients.active, true));
  const enabled = await connection.db
    .select({
      clientId: schema.checks.clientId,
      checkKey: schema.checks.checkKey,
      scheduleCron: schema.checks.scheduleCron,
    })
    .from(schema.checks)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.checks.clientId))
    .where(and(eq(schema.clients.active, true), eq(schema.checks.enabled, true)));
  const scheduled = await syncSchedules(
    queues,
    active.map((client) => ({
      ...client,
      checks: enabled.filter((check) => check.clientId === client.id && catalog.has(check.checkKey)),
    })),
  );
  const fixtureOnly = active.filter((client) => !isDemoClient(client.id));
  if (config.ingestMode === "fixture" && fixtureOnly.length > 0) {
    logger.warn(NOT_INGESTED, {
      clients: fixtureOnly.map((client) => client.id).join(","),
    });
  }
  if (scheduled.rejected.length > 0) {
    logger.error("schedules rejected", { schedules: scheduled.rejected.join(", ") });
  }
  logger.info("schedules synced", { clients: active.length, schedules: scheduled.scheduled });
}

await syncActiveSchedules();
const resync = setInterval(() => {
  syncActiveSchedules().catch((error: unknown) => logger.error("schedule sync failed", { error: String(error) }));
}, SCHEDULE_SYNC_MS);
const webhookGate =
  config.n8nBaseUrl === null
    ? null
    : await listenWebhookGate(config.webhookGatePort, {
        secret: storedSecretReader(connection.db, process.env),
        n8nBaseUrl: config.n8nBaseUrl,
        fetch,
        logger,
      }).catch((error: unknown) => {
        logger.error("shopify webhook gate not started", { port: config.webhookGatePort, error: String(error) });
        return null;
      });
const health = await listenHealth(config.healthPort, async () => {
  await connection.db.execute(sql`select 1`);
  const gateUp = config.n8nBaseUrl === null || webhookGate !== null;
  return gateUp && [...workers, ...consoleWorkers].every((worker) => worker.isRunning());
});
logger.info("worker started", {
  ingest: config.ingestMode,
  runtime: runtime.kind,
  checks: catalog.size,
  skills: skills.size,
  healthPort: config.healthPort,
  webhookGatePort: webhookGate === null ? null : config.webhookGatePort,
});

async function shutdown(signal: string): Promise<void> {
  logger.info("worker stopping", { signal });
  clearInterval(resync);
  health.close();
  await new Promise((resolve) => (webhookGate === null ? resolve(null) : webhookGate.close(resolve)));
  await closeAll([...workers, ...consoleWorkers]);
  await closeAll(Object.values(queues));
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

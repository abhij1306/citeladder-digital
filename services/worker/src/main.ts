import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, schema } from "@citeladder/db";
import { ingestorFromEnv } from "@citeladder/ingest";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { eq, sql } from "drizzle-orm";
import { configFromEnv } from "./config.ts";
import { crmSocialSourcesFromEnv, messagingSourcesFromEnv } from "./engine-sources.ts";
import { listenHealth } from "./health.ts";
import { closeAll, createQueues, createWorkers } from "./queues.ts";
import { syncSchedules } from "./schedules.ts";

const SCHEDULE_SYNC_MS = 5 * 60_000;

const logger = createLogger("worker");
const config = configFromEnv(process.env);
const connection = connect(config.databaseUrl);
const demoOnly = (clientId: string) => (clientId === DEMO_CLIENT_SLUG ? demoData() : null);

const settings = {
  connection: { url: config.redisUrl, maxRetriesPerRequest: null },
  prefix: "citeladder",
  attempts: 3,
  backoffMs: 30_000,
};
const queues = createQueues(settings);
const workers = createWorkers(
  settings,
  {
    db: connection.db,
    ingestor: ingestorFromEnv(process.env, { db: connection.db, fixtureFor: demoOnly }),
    engineFixtures: config.ingestMode === "fixture" ? demoOnly : () => null,
    messagingSources: messagingSourcesFromEnv(process.env, { fetch, logger, now: () => new Date() }),
    crmSocialSources: crmSocialSourcesFromEnv(process.env, {
      fetch,
      logger,
      now: () => new Date(),
      contactKeySecret: config.contactKeySecret,
    }),
    contactKeySecret: config.contactKeySecret,
    logger,
    now: () => new Date(),
  },
  queues,
);
const logBullmqError = (error: Error) => logger.error("bullmq error", { error: error.message });
for (const worker of workers) worker.on("error", logBullmqError);
for (const queue of Object.values(queues)) queue.on("error", logBullmqError);

async function syncActiveSchedules(): Promise<void> {
  const active = await connection.db
    .select({ id: schema.clients.id, timezone: schema.clients.timezone })
    .from(schema.clients)
    .where(eq(schema.clients.active, true));
  const scheduled = await syncSchedules(queues, active);
  const fixtureOnly = active.filter((client) => client.id !== DEMO_CLIENT_SLUG);
  if (config.ingestMode === "fixture" && fixtureOnly.length > 0) {
    logger.warn("INGEST_MODE=fixture loads demo data only; these clients get no ingestion", {
      clients: fixtureOnly.map((client) => client.id).join(","),
    });
  }
  logger.info("schedules synced", { clients: active.length, schedules: scheduled });
}

await syncActiveSchedules();
const resync = setInterval(() => {
  syncActiveSchedules().catch((error: unknown) => logger.error("schedule sync failed", { error: String(error) }));
}, SCHEDULE_SYNC_MS);
const health = await listenHealth(config.healthPort, async () => {
  await connection.db.execute(sql`select 1`);
  return workers.every((worker) => worker.isRunning());
});
logger.info("worker started", { ingest: config.ingestMode, healthPort: config.healthPort });

async function shutdown(signal: string): Promise<void> {
  logger.info("worker stopping", { signal });
  clearInterval(resync);
  health.close();
  await closeAll(workers);
  await closeAll(Object.values(queues));
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

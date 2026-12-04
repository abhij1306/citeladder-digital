import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, schema } from "@citeladder/db";
import { ingestorFromEnv } from "@citeladder/ingest";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { eq, sql } from "drizzle-orm";
import { configFromEnv } from "./config.ts";
import { listenHealth } from "./health.ts";
import { closeAll, createQueues, createWorkers } from "./queues.ts";
import { syncSchedules } from "./schedules.ts";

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
    contactKeySecret: config.contactKeySecret,
    logger,
    now: () => new Date(),
  },
  queues,
);

const active = await connection.db
  .select({ id: schema.clients.id, timezone: schema.clients.timezone })
  .from(schema.clients)
  .where(eq(schema.clients.active, true));
const scheduled = await syncSchedules(queues, active);
const health = await listenHealth(config.healthPort, async () => {
  await connection.db.execute(sql`select 1`);
  return workers.every((worker) => worker.isRunning());
});
logger.info("worker started", {
  ingest: config.ingestMode,
  clients: active.length,
  schedules: scheduled,
  healthPort: config.healthPort,
});

async function shutdown(signal: string): Promise<void> {
  logger.info("worker stopping", { signal });
  health.close();
  await closeAll(workers);
  await closeAll(Object.values(queues));
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

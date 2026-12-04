import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, schema } from "@citeladder/db";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { eq } from "drizzle-orm";
import { configFromEnv, type WorkerConfig } from "./config.ts";
import { airbyteSettings, createAirbyteClient, createAirbyteIngestor } from "./ingest/airbyte.ts";
import { createFixtureIngestor } from "./ingest/fixture.ts";
import type { Ingestor } from "./ingest/ingestor.ts";
import { closeAll, createQueues, createWorkers } from "./queues.ts";
import { syncSchedules } from "./schedules.ts";
import type { Database } from "@citeladder/db";

const logger = createLogger("worker");
const config = configFromEnv();
const connection = connect(config.databaseUrl);
const demoOnly = (clientId: string) => (clientId === DEMO_CLIENT_SLUG ? demoData() : null);

function ingestorFor(db: Database, ingest: WorkerConfig["ingest"]): Ingestor {
  switch (ingest.kind) {
    case "fixture":
      return createFixtureIngestor(db, demoOnly);
    case "airbyte":
      return createAirbyteIngestor(createAirbyteClient(airbyteSettings(ingest)), ingest.connections);
    default: {
      const unreachable: never = ingest;
      return unreachable;
    }
  }
}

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
    ingestor: ingestorFor(connection.db, config.ingest),
    engineFixtures: config.ingest.kind === "fixture" ? demoOnly : () => null,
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
logger.info("worker started", { ingest: config.ingest.kind, clients: active.length, schedules: scheduled });

async function shutdown(signal: string): Promise<void> {
  logger.info("worker stopping", { signal });
  await closeAll(workers);
  await closeAll(Object.values(queues));
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", (signal) => void shutdown(signal));
process.once("SIGINT", (signal) => void shutdown(signal));

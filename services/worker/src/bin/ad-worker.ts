import { createLogger, QUEUE_PREFIX } from "@citeladder/core";
import { connect } from "@citeladder/db";
import { z } from "zod";
import { adJobDepsFromEnv, createAdWorker } from "../ads/worker.ts";
import { withStoredSecrets } from "../secret-env.ts";

const logger = createLogger("worker:ads");
const env = z
  .object({ DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }), REDIS_URL: z.url({ protocol: /^rediss?$/ }) })
  .parse(process.env);
const connection = connect(env.DATABASE_URL);
const withSecrets = await withStoredSecrets(connection.db, { env: process.env, logger });
const worker = createAdWorker(
  { connection: { url: env.REDIS_URL, maxRetriesPerRequest: null }, prefix: QUEUE_PREFIX },
  adJobDepsFromEnv(connection.db, { env: withSecrets, logger }),
);
worker.on("error", (error: Error) => logger.error("bullmq error", { error: error.message }));
await worker.waitUntilReady();
logger.info("ad worker started");

async function shutdown(): Promise<void> {
  await worker.close();
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

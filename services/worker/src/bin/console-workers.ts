import { randomBytes } from "node:crypto";
import { blankToNull } from "@citeladder/adapters/kit";
import { createRuntime } from "@citeladder/agent-runtime";
import { createLogger, QUEUE_PREFIX } from "@citeladder/core";
import { connect } from "@citeladder/db";
import { directDepsFromEnv } from "@citeladder/ingest";
import { z } from "zod";
import { adJobDepsFromEnv, createAdVisualWorker, createAdWorker } from "../ads/worker.ts";
import { createEngineWriteWorker, engineWriteDepsFromEnv } from "../engine-writes/worker.ts";
import { createPageAuditWorker } from "../page-audits/worker.ts";
import { boxFromEnv, withStoredSecrets } from "../secret-env.ts";
import { createE2eDirectWorkers } from "./e2e-direct-worker.ts";

const logger = createLogger("worker:console-jobs");
const env = z
  .object({ DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }), REDIS_URL: z.url({ protocol: /^rediss?$/ }) })
  .parse(process.env);
const connection = connect(env.DATABASE_URL);
const withSecrets = await withStoredSecrets(connection.db, { env: process.env, logger });
const settings = { connection: { url: env.REDIS_URL, maxRetriesPerRequest: null }, prefix: QUEUE_PREFIX };
const runtime = createRuntime({
  env: {
    ...process.env,
    MCP_RUN_TOKEN_SECRET: blankToNull(process.env["MCP_RUN_TOKEN_SECRET"]) ?? randomBytes(32).toString("hex"),
  },
  logger,
  fakeScripts: () => undefined,
});
const now = () => new Date();
const adJobDeps = adJobDepsFromEnv(connection.db, { env: withSecrets, logger, runtime });
const workers = [
  ...createE2eDirectWorkers(settings, {
    db: connection.db,
    now,
    tracking: { kind: "fixture" },
    direct: {
      access: directDepsFromEnv(process.env, { db: connection.db, box: boxFromEnv(process.env), fetch, logger, now }),
      seededOnly: () => false,
    },
  }),
  createAdWorker(settings, adJobDeps),
  createAdVisualWorker(settings, adJobDeps),
  createPageAuditWorker(settings, { db: connection.db, logger, now }),
  createEngineWriteWorker(
    settings,
    engineWriteDepsFromEnv(connection.db, {
      env: withSecrets,
      logger,
      fetch,
      contactKeySecret: blankToNull(process.env["CONTACT_KEY_SECRET"]),
    }),
  ),
];
for (const worker of workers)
  worker.on("error", (error: Error) => logger.error("bullmq error", { error: error.message }));
await Promise.all(workers.map((worker) => worker.waitUntilReady()));
logger.info("console job workers started", { workers: workers.length });

async function shutdown(): Promise<void> {
  await Promise.all(workers.map((worker) => worker.close()));
  await connection.close();
  process.exit(0);
}

process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());

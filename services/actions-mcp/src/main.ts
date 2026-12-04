import { fileURLToPath } from "node:url";
import { createLogger } from "@citeladder/core";
import { connect } from "@citeladder/db";
import { DEFAULT_MCP_PORT, listenMcp, RUN_TOKEN_SECRET_MIN_BYTES } from "@citeladder/mcp-host";
import { z } from "zod";
import { createActionsServer, loadMeasurementQueryIds, NoMeasurementQueriesError } from "./server.ts";

const env = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    MCP_RUN_TOKEN_SECRET: z.string().min(RUN_TOKEN_SECRET_MIN_BYTES),
    ACTIONS_MCP_PORT: z.coerce.number().int().positive().optional(),
    HEALTH_PORT: z.coerce.number().int().positive().default(DEFAULT_MCP_PORT),
    ACTIONS_MCP_HOST: z.string().min(1).default("0.0.0.0"),
    MEASUREMENT_QUERIES_DIR: z
      .string()
      .min(1)
      .default(fileURLToPath(new URL("../../../packages/agents/measurement-queries", import.meta.url))),
  })
  .parse(process.env);

const logger = createLogger("actions-mcp");
const { db, close } = connect(env.DATABASE_URL);
const queryIds = await loadMeasurementQueryIds(env.MEASUREMENT_QUERIES_DIR).catch((error: unknown) => {
  if (!(error instanceof NoMeasurementQueriesError)) throw error;
  logger.error("actions-mcp not started", { reason: error.message });
  return process.exit(1);
});
logger.info("measurement queries loaded", { count: queryIds.size, folder: env.MEASUREMENT_QUERIES_DIR });

const server = await listenMcp({
  secret: env.MCP_RUN_TOKEN_SECRET,
  logger,
  port: env.ACTIONS_MCP_PORT ?? env.HEALTH_PORT,
  host: env.ACTIONS_MCP_HOST,
  factory: (run) => createActionsServer({ db, queryIds }, run),
});

const shutdown = () => {
  server.close(() => {
    void close().then(() => process.exit(0));
  });
};

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

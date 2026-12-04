import { createLogger } from "@citeladder/core";
import { DEFAULT_MCP_PORT, listenMcp, RUN_TOKEN_SECRET_MIN_BYTES } from "@citeladder/mcp-host";
import { z } from "zod";
import { createWarehouseServer } from "./server.ts";
import { createWarehouse, DEFAULT_ROW_CAP, DEFAULT_TIMEOUT_MS } from "./warehouse.ts";

const env = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    MCP_RUN_TOKEN_SECRET: z.string().min(RUN_TOKEN_SECRET_MIN_BYTES),
    WAREHOUSE_MCP_PORT: z.coerce.number().int().positive().optional(),
    HEALTH_PORT: z.coerce.number().int().positive().default(DEFAULT_MCP_PORT),
    WAREHOUSE_MCP_HOST: z.string().min(1).default("0.0.0.0"),
    WAREHOUSE_TIMEOUT_MS: z.coerce.number().int().positive().default(DEFAULT_TIMEOUT_MS),
    WAREHOUSE_ROW_CAP: z.coerce.number().int().positive().default(DEFAULT_ROW_CAP),
  })
  .parse(process.env);

const logger = createLogger("warehouse-mcp");
const warehouse = createWarehouse({
  url: env.DATABASE_URL,
  logger,
  timeoutMs: env.WAREHOUSE_TIMEOUT_MS,
  rowCap: env.WAREHOUSE_ROW_CAP,
});

const server = await listenMcp({
  secret: env.MCP_RUN_TOKEN_SECRET,
  logger,
  port: env.WAREHOUSE_MCP_PORT ?? env.HEALTH_PORT,
  host: env.WAREHOUSE_MCP_HOST,
  factory: (run) => createWarehouseServer(warehouse, run),
});

const shutdown = () => {
  server.close(() => {
    void warehouse.close().then(() => process.exit(0));
  });
};

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

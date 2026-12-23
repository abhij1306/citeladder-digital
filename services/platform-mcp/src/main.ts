import { createLogger, LIMITS } from "@citeladder/core";
import { connect, secretBox } from "@citeladder/db";
import { DEFAULT_MCP_PORT, RUN_TOKEN_SECRET_MIN_BYTES } from "@citeladder/mcp-host";
import { serve } from "@hono/node-server";
import { z } from "zod";
import { createGatewayFetch } from "./gateway.ts";
import { googleTokens } from "@citeladder/adapters/google-oauth";
import { createRateLimiter } from "./host.ts";
import { cachedSettings, storedSecretsLoader } from "./settings.ts";

const env = z
  .object({
    DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
    MCP_RUN_TOKEN_SECRET: z.string().min(RUN_TOKEN_SECRET_MIN_BYTES),
    APP_ENCRYPTION_KEY: z.string().trim().optional(),
    PLATFORM_MCP_PORT: z.coerce.number().int().positive().optional(),
    HEALTH_PORT: z.coerce.number().int().positive().default(DEFAULT_MCP_PORT),
    PLATFORM_MCP_HOST: z.string().min(1).default("0.0.0.0"),
  })
  .parse(process.env);

const logger = createLogger("platform-mcp");
const connection = connect(env.DATABASE_URL);
const key = env.APP_ENCRYPTION_KEY ?? "";
if (key === "") logger.warn("APP_ENCRYPTION_KEY is not set: platform tokens come from the environment only");

const fetch = createGatewayFetch({
  secret: env.MCP_RUN_TOKEN_SECRET,
  deps: {
    settings: cachedSettings({
      env: process.env,
      load: key === "" ? null : storedSecretsLoader(connection.db, { box: secretBox(key), logger }),
      ttlMs: LIMITS.platformSettingsTtlSeconds * 1000,
      logger,
    }),
    http: { fetch: globalThis.fetch, logger, timeoutMs: LIMITS.platformRequestTimeoutMs },
    tokens: googleTokens(),
    limiter: createRateLimiter({ limit: LIMITS.platformToolCallsPerMinute, windowMs: 60_000 }),
    logger,
  },
});

const port = env.PLATFORM_MCP_PORT ?? env.HEALTH_PORT;
const server = serve({ fetch, port, hostname: env.PLATFORM_MCP_HOST }, (info) => {
  logger.info("platform mcp listening", { port: info.port, host: env.PLATFORM_MCP_HOST });
});

const shutdown = () => {
  server.close(() => {
    void connection.close().then(() => process.exit(0));
  });
};

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

import { serve } from "@hono/node-server";
import { z } from "zod";
import { createApp } from "./app.ts";
import { createStore } from "./store.ts";

const env = z
  .object({
    MOCKS_PORT: z.coerce.number().int().positive().default(4010),
    MOCKS_HOST: z.string().min(1).default("0.0.0.0"),
    MOCKS_SCENARIO: z.string().min(1).default("default"),
    MOCKS_SHOPIFY_WEBHOOK_SECRET: z.string().min(1).optional(),
  })
  .parse(process.env);

const app = createApp(
  createStore({ scenario: env.MOCKS_SCENARIO }),
  env.MOCKS_SHOPIFY_WEBHOOK_SECRET === undefined ? {} : { shopifyWebhookSecret: env.MOCKS_SHOPIFY_WEBHOOK_SECRET },
);

const server = serve({ fetch: app.fetch, port: env.MOCKS_PORT, hostname: env.MOCKS_HOST }, (info) => {
  process.stdout.write(`${JSON.stringify({ level: "info", msg: "mocks listening", port: info.port })}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

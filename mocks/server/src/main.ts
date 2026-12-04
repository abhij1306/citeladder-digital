import { serve } from "@hono/node-server";
import { z } from "zod";
import { createApp } from "./app.ts";

const env = z
  .object({
    MOCKS_PORT: z.coerce.number().int().positive().default(4010),
    MOCKS_HOST: z.string().min(1).default("0.0.0.0"),
  })
  .parse(process.env);

const server = serve({ fetch: createApp().fetch, port: env.MOCKS_PORT, hostname: env.MOCKS_HOST }, (info) => {
  process.stdout.write(`${JSON.stringify({ level: "info", msg: "mocks listening", port: info.port })}\n`);
});

const shutdown = () => {
  server.close(() => process.exit(0));
};

process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

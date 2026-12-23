import { parseIngestEnv, type IngestEnv } from "@citeladder/ingest";
import { z } from "zod";

export const DEFAULT_HEALTH_PORT = 8080;
export const DEFAULT_WEBHOOK_GATE_PORT = 8090;

const baseSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CONTACT_KEY_SECRET: z.string().min(16),
  HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).default(DEFAULT_HEALTH_PORT),
  WEBHOOK_GATE_PORT: z.coerce.number().int().min(1).max(65_535).default(DEFAULT_WEBHOOK_GATE_PORT),
  N8N_BASE_URL: z.url({ protocol: /^https?$/ }).optional(),
  CONSOLE_URL: z.url({ protocol: /^https?$/ }).default("http://localhost:3000"),
});

export type WorkerConfig = {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly contactKeySecret: string;
  readonly healthPort: number;
  readonly webhookGatePort: number;
  readonly n8nBaseUrl: string | null;
  readonly consoleUrl: string;
  readonly ingestMode: IngestEnv["INGEST_MODE"];
};

function blankToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

export function configFromEnv(env: NodeJS.ProcessEnv): WorkerConfig {
  const base = baseSchema.parse({
    ...env,
    HEALTH_PORT: blankToUndefined(env["HEALTH_PORT"]),
    WEBHOOK_GATE_PORT: blankToUndefined(env["WEBHOOK_GATE_PORT"]),
    N8N_BASE_URL: blankToUndefined(env["N8N_BASE_URL"]),
    CONSOLE_URL: blankToUndefined(env["CONSOLE_URL"]),
  });
  return {
    databaseUrl: base.DATABASE_URL,
    redisUrl: base.REDIS_URL,
    contactKeySecret: base.CONTACT_KEY_SECRET,
    healthPort: base.HEALTH_PORT,
    webhookGatePort: base.WEBHOOK_GATE_PORT,
    n8nBaseUrl: base.N8N_BASE_URL ?? null,
    consoleUrl: base.CONSOLE_URL.replace(/\/+$/, ""),
    ingestMode: parseIngestEnv(env).INGEST_MODE,
  };
}

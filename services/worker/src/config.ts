import { parseIngestEnv, type IngestEnv } from "@citeladder/ingest";
import { z } from "zod";

export const DEFAULT_HEALTH_PORT = 8080;

const baseSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CONTACT_KEY_SECRET: z.string().min(16),
  HEALTH_PORT: z.coerce.number().int().min(1).max(65_535).default(DEFAULT_HEALTH_PORT),
});

export type WorkerConfig = {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly contactKeySecret: string;
  readonly healthPort: number;
  readonly ingestMode: IngestEnv["INGEST_MODE"];
};

function blankToUndefined(value: string | undefined): string | undefined {
  return value === undefined || value.trim() === "" ? undefined : value;
}

export function configFromEnv(env: NodeJS.ProcessEnv): WorkerConfig {
  const base = baseSchema.parse({ ...env, HEALTH_PORT: blankToUndefined(env["HEALTH_PORT"]) });
  return {
    databaseUrl: base.DATABASE_URL,
    redisUrl: base.REDIS_URL,
    contactKeySecret: base.CONTACT_KEY_SECRET,
    healthPort: base.HEALTH_PORT,
    ingestMode: parseIngestEnv(env).INGEST_MODE,
  };
}

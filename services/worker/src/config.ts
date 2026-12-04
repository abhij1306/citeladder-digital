import { z } from "zod";

const airbyteConnectionsSchema = z.record(
  z.string(),
  z.partialRecord(z.enum(["shopify", "ads"]), z.array(z.uuid()).min(1)),
);

const baseSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  CONTACT_KEY_SECRET: z.string().min(16),
});

const ingestSchema = z.discriminatedUnion("INGEST_MODE", [
  z.object({ INGEST_MODE: z.literal("fixture") }),
  z.object({
    INGEST_MODE: z.literal("airbyte"),
    AIRBYTE_API_BASE: z.url(),
    AIRBYTE_CLIENT_ID: z.string().min(1),
    AIRBYTE_CLIENT_SECRET: z.string().min(1),
    AIRBYTE_CONNECTIONS: z
      .string()
      .transform((text) => JSON.parse(text))
      .pipe(airbyteConnectionsSchema),
  }),
]);

export type AirbyteConnections = z.infer<typeof airbyteConnectionsSchema>;

export type IngestConfig =
  | { readonly kind: "fixture" }
  | {
      readonly kind: "airbyte";
      readonly apiBase: string;
      readonly clientId: string;
      readonly clientSecret: string;
      readonly connections: AirbyteConnections;
    };

export type WorkerConfig = {
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly contactKeySecret: string;
  readonly ingest: IngestConfig;
};

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const base = baseSchema.parse(env);
  const ingest = ingestSchema.parse({ INGEST_MODE: "fixture", ...env });
  return {
    databaseUrl: base.DATABASE_URL,
    redisUrl: base.REDIS_URL,
    contactKeySecret: base.CONTACT_KEY_SECRET,
    ingest:
      ingest.INGEST_MODE === "fixture"
        ? { kind: "fixture" }
        : {
            kind: "airbyte",
            apiBase: ingest.AIRBYTE_API_BASE,
            clientId: ingest.AIRBYTE_CLIENT_ID,
            clientSecret: ingest.AIRBYTE_CLIENT_SECRET,
            connections: ingest.AIRBYTE_CONNECTIONS,
          },
  };
}

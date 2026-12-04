import type { Database } from "@citeladder/db";
import { z } from "zod";
import { airbyteConnectionsSchema, airbyteSettings, createAirbyteClient, createAirbyteIngestor } from "./airbyte.ts";
import { createAirbyteSyncs, type AirbyteSyncs } from "./airbyte-sync.ts";
import { createFixtureIngestor, type FixtureSource } from "./fixture.ts";
import type { Ingestor } from "./ingestor.ts";

const jsonText = z.string().transform((text, context) => {
  try {
    const value: unknown = JSON.parse(text);
    return value;
  } catch {
    context.addIssue({ code: "custom", message: "must be JSON" });
    return z.NEVER;
  }
});

export const ingestEnvSchema = z.discriminatedUnion("INGEST_MODE", [
  z.object({ INGEST_MODE: z.literal("fixture") }),
  z.object({
    INGEST_MODE: z.literal("airbyte"),
    AIRBYTE_API_BASE: z.url({ protocol: /^https?$/ }),
    AIRBYTE_CLIENT_ID: z.string().min(1),
    AIRBYTE_CLIENT_SECRET: z.string().min(1),
    AIRBYTE_CONNECTIONS: jsonText.pipe(airbyteConnectionsSchema),
  }),
]);

export type IngestEnv = z.infer<typeof ingestEnvSchema>;

export function parseIngestEnv(env: NodeJS.ProcessEnv): IngestEnv {
  const mode = env["INGEST_MODE"]?.trim() ?? "";
  return ingestEnvSchema.parse({ ...env, INGEST_MODE: mode === "" ? "fixture" : mode });
}

type AirbyteEnv = Extract<IngestEnv, { INGEST_MODE: "airbyte" }>;

function clientFromEnv(parsed: AirbyteEnv) {
  return createAirbyteClient(
    airbyteSettings({
      apiBase: parsed.AIRBYTE_API_BASE,
      clientId: parsed.AIRBYTE_CLIENT_ID,
      clientSecret: parsed.AIRBYTE_CLIENT_SECRET,
    }),
  );
}

export type SyncTracking = { readonly kind: "fixture" } | { readonly kind: "airbyte"; readonly syncs: AirbyteSyncs };

export function syncTrackingFromEnv(env: NodeJS.ProcessEnv): SyncTracking {
  const parsed = parseIngestEnv(env);
  switch (parsed.INGEST_MODE) {
    case "fixture":
      return { kind: "fixture" };
    case "airbyte":
      return { kind: "airbyte", syncs: createAirbyteSyncs(clientFromEnv(parsed), parsed.AIRBYTE_CONNECTIONS) };
    default: {
      const unreachable: never = parsed;
      return unreachable;
    }
  }
}

export function ingestorFromEnv(
  env: NodeJS.ProcessEnv,
  deps: { readonly db: Database; readonly fixtureFor: FixtureSource },
): Ingestor {
  const parsed = parseIngestEnv(env);
  switch (parsed.INGEST_MODE) {
    case "fixture":
      return createFixtureIngestor(deps.db, deps.fixtureFor);
    case "airbyte":
      return createAirbyteIngestor(clientFromEnv(parsed), parsed.AIRBYTE_CONNECTIONS);
    default: {
      const unreachable: never = parsed;
      return unreachable;
    }
  }
}

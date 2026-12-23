import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import type { IngestEnv } from "@citeladder/ingest";
import { NO_CRM_SOCIAL } from "./crm-social.ts";
import type { JobDeps } from "./jobs.ts";

export const SEEDED_ONLY = "INGEST_MODE=fixture: the demo client's data comes from pnpm db:seed only";
export const NOT_INGESTED = "No account is connected: connect it in the Console, or set INGEST_MODE=airbyte";

type EngineSources = Pick<JobDeps, "messagingSources" | "crmSocialSources">;
type ModeDeps = Pick<JobDeps, "ingestor" | "engineFixtures" | "messagingSources" | "crmSocialSources">;

export function seededOnlyFor(ingestMode: IngestEnv["INGEST_MODE"]): (clientId: string) => boolean {
  return (clientId) => ingestMode === "fixture" && clientId === DEMO_CLIENT_SLUG;
}

export function ingestModeDeps(ingestMode: IngestEnv["INGEST_MODE"], sources: EngineSources): ModeDeps {
  const seededOnly = seededOnlyFor(ingestMode);
  return {
    ingestor: {
      ingest: ({ clientId }) =>
        Promise.resolve({ kind: "skipped", reason: seededOnly(clientId) ? SEEDED_ONLY : NOT_INGESTED }),
    },
    engineFixtures: () => null,
    messagingSources: (client) => (seededOnly(client.clientId) ? [] : sources.messagingSources(client)),
    crmSocialSources: (client) => (seededOnly(client.clientId) ? NO_CRM_SOCIAL : sources.crmSocialSources(client)),
  };
}

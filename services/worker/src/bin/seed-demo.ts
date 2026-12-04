import { mcpServerUrls, type AgentRuntime } from "@citeladder/agent-runtime";
import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, databaseUrlFromEnv, schema } from "@citeladder/db";
import { createFixtureIngestor } from "@citeladder/ingest";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { z } from "zod";
import { NO_CRM_SOCIAL } from "../crm-social.ts";
import { MISSING_CLIENT, runJob, type JobDeps, type JobName } from "../jobs.ts";

const DEMO_ONLY_SECRET = "demo-fixture-contact-key-secret";
const DEMO_CONNECTIONS = [
  { kind: "shopify", externalRef: "demo-home-textiles.myshopify.com", method: "airbyte", scopes: ["read"] },
  { kind: "google_ads", externalRef: "123-456-7890", method: "airbyte+mcp", scopes: ["read", "assets"] },
  { kind: "meta_ads", externalRef: "act_1234567890", method: "airbyte+mcp", scopes: ["read", "manage"] },
  { kind: "ga4", externalRef: "properties/123456789", method: "mcp", scopes: ["read"] },
  { kind: "citeladder", externalRef: "demo_home_textiles", method: "mcp", scopes: ["read"] },
  { kind: "whatsapp", externalRef: "demo-waba", method: "engine", scopes: ["send_templates"] },
  { kind: "listmonk", externalRef: "client:demo_home_textiles", method: "engine", scopes: ["send"] },
  { kind: "postiz", externalRef: "demo-organisation", method: "engine", scopes: ["publish"] },
] as const satisfies readonly Omit<typeof schema.connections.$inferInsert, "clientId">[];
const SEED_JOBS: readonly JobName[] = ["ingest_shopify", "ingest_ads", "pull_engines", "refresh", "match_orders"];

const configuredSecret = process.env["CONTACT_KEY_SECRET"]?.trim();
const secret = z
  .string()
  .min(16)
  .default(DEMO_ONLY_SECRET)
  .parse(configuredSecret === "" ? undefined : configuredSecret);
const logger = createLogger("worker:seed-demo");
const { db, close } = connect(databaseUrlFromEnv());
const SEED_RUNTIME: AgentRuntime = {
  kind: "fake",
  runCheck: () => Promise.reject(new Error("the demo seed runs no agents")),
};
const fixtureFor = (clientId: string) => (clientId === DEMO_CLIENT_SLUG ? demoData() : null);
const deps: JobDeps = {
  db,
  ingestor: createFixtureIngestor(db, fixtureFor),
  tracking: { kind: "fixture" },
  agents: { runtime: SEED_RUNTIME, catalog: new Map(), toolUrls: mcpServerUrls(process.env), staleAfterMs: 60_000 },
  engineFixtures: fixtureFor,
  messagingSources: () => [],
  crmSocialSources: () => NO_CRM_SOCIAL,
  contactKeySecret: secret,
  enqueue: () => Promise.resolve(),
  followUp: () => Promise.resolve(),
  logger,
  now: () => new Date(),
};

try {
  await SEED_JOBS.reduce<Promise<unknown>>(
    (previous, name) =>
      previous
        .then(() => runJob(deps, { name, id: `${name}-seed`, payload: { clientId: DEMO_CLIENT_SLUG }, retried: false }))
        .then((counts) => {
          if (counts["skipped"] === MISSING_CLIENT) throw new Error(`${name} skipped: ${MISSING_CLIENT}`);
        }),
    Promise.resolve(),
  );
  const syncedAt = new Date();
  await db
    .insert(schema.connections)
    .values(
      DEMO_CONNECTIONS.map((row) => ({
        ...row,
        scopes: [...row.scopes],
        clientId: DEMO_CLIENT_SLUG,
        state: "healthy" as const,
        lastSyncAt: syncedAt,
      })),
    )
    .onConflictDoUpdate({
      target: [schema.connections.clientId, schema.connections.kind, schema.connections.externalRef],
      set: { state: "healthy", lastSyncAt: syncedAt, lastError: null },
    });
  logger.info("demo client data loaded", { clientId: DEMO_CLIENT_SLUG });
} catch (error) {
  logger.error("demo seed failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await close();
}

import { mcpServerUrls, type AgentRuntime } from "@citeladder/agent-runtime";
import { createLogger, DEMO_CLIENT_SLUG } from "@citeladder/core";
import { connect, databaseUrlFromEnv } from "@citeladder/db";
import { createFixtureIngestor } from "@citeladder/ingest";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { z } from "zod";
import { NO_TARGETS } from "../actions/targets.ts";
import { NO_CRM_SOCIAL } from "../crm-social.ts";
import { MISSING_CLIENT, runJob, type JobDeps, type JobName } from "../jobs.ts";

const DEMO_ONLY_SECRET = "demo-fixture-contact-key-secret";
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
  executionTargets: () => NO_TARGETS,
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
  logger.info("demo client data loaded", { clientId: DEMO_CLIENT_SLUG });
} catch (error) {
  logger.error("demo seed failed", { error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
} finally {
  await close();
}

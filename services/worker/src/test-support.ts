import { createLogger } from "@citeladder/core";
import { createClient } from "@citeladder/db";
import { createTestDatabase, type TestDatabase } from "@citeladder/db/testing";
import { demoData } from "@citeladder/mocks-server/airbyte";
import { createFixtureIngestor } from "@citeladder/ingest";
import { NO_CRM_SOCIAL } from "./crm-social.ts";
import { runJob, type JobDeps, type JobName } from "./jobs.ts";
import { chainedJobId } from "./queues.ts";

export const TEST_CONTACT_SECRET = "test-only-contact-key-secret";
export const TEST_NOW = new Date("2026-12-04T06:30:00Z");

export type DemoClient = { readonly database: TestDatabase; readonly clientId: string };

export async function createDemoClient(adminUrl: string): Promise<DemoClient> {
  const database = await createTestDatabase(adminUrl);
  const clientId = `${database.prefix}_demo`;
  await createClient(database.db, { client: { slug: clientId, name: "Demo Home Textiles" }, actor: "test" });
  return { database, clientId };
}

export function demoDeps(demo: DemoClient): Omit<JobDeps, "enqueue"> {
  const fixtureFor = (clientId: string) => (clientId === demo.clientId ? demoData() : null);
  return {
    db: demo.database.db,
    ingestor: createFixtureIngestor(demo.database.db, fixtureFor),
    engineFixtures: fixtureFor,
    messagingSources: () => [],
    crmSocialSources: () => NO_CRM_SOCIAL,
    contactKeySecret: TEST_CONTACT_SECRET,
    logger: createLogger("worker-test", () => undefined),
    now: () => TEST_NOW,
  };
}

export async function runInline(demo: DemoClient, names: readonly JobName[]): Promise<void> {
  const deps: JobDeps = {
    ...demoDeps(demo),
    enqueue: async (name, input) => {
      await runJob(deps, {
        name,
        id: chainedJobId(name, input),
        payload: { clientId: input.clientId, rematchAll: input.rematchAll },
        retried: false,
      });
    },
  };
  await names.reduce<Promise<unknown>>(
    (previous, name) =>
      previous.then(() =>
        runJob(deps, { name, id: `${name}-inline`, payload: { clientId: demo.clientId }, retried: false }),
      ),
    Promise.resolve(),
  );
}

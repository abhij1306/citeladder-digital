import { competitorAdSourcesFromEnv, type PullSource } from "@citeladder/adapters/competitor-ads";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { createClient, upsertCompetitors } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, type DemoClient } from "../test-support.ts";
import { NO_COMPETITORS, NO_PULL_SOURCE, pullCompetitorAds } from "./competitor-pull.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-11-30T06:00:00Z");
const logger = createLogger("competitor-pull-test", () => undefined);

function adLibrarySources(token: string): readonly PullSource[] {
  const app = createApp();
  return competitorAdSourcesFromEnv(
    { META_GRAPH_BASE_URL: "http://mocks.test/meta/v27.0", META_AD_LIBRARY_TOKEN: token },
    { fetch: async (url, init) => app.request(url, init), logger, retry: NO_WAIT },
  ).pulls;
}

describe.skipIf(adminUrl === undefined)("pull_competitor_ads writer", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  });

  afterAll(() => demo.database.close());

  it("skips without an enabled source or without competitors", async () => {
    const db = demo.database.db;
    const input = { clientId: demo.clientId, timeZone: "Asia/Kolkata" };
    expect(await pullCompetitorAds({ db, sources: adLibrarySources(""), logger, now: () => NOW }, input)).toEqual({
      skipped: NO_PULL_SOURCE,
    });
    expect(await pullCompetitorAds({ db, sources: adLibrarySources("t"), logger, now: () => NOW }, input)).toEqual({
      skipped: NO_COMPETITORS,
    });
  });

  it("pulls each competitor's Ad Library ads on the job, once per ad", async () => {
    const db = demo.database.db;
    await upsertCompetitors(db, {
      clientId: demo.clientId,
      rows: [
        { name: "Rival Linen Co", fbPageId: "300000000001", igHandle: null, website: null, source: "manual" },
        { name: "No Page Store", fbPageId: null, igHandle: null, website: null, source: "manual" },
      ],
    });
    const base = demoDeps(demo);
    const deps = {
      ...base,
      writers: { ...base.writers, competitorPulls: adLibrarySources("test-token") },
      now: () => NOW,
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    const run = () =>
      runJob(deps, {
        name: "pull_competitor_ads",
        id: "pull-test",
        payload: { clientId: demo.clientId },
        retried: false,
      });
    const first = await run();
    expect(first).toMatchObject({ sources: "meta_api", competitors: 2, skippedCompetitors: 1, failedPulls: 0 });
    expect(first["ads"]).toBeGreaterThan(0);
    expect(await run()).toEqual(first);
    const sql = db.$client;
    const [row] = await sql<{ ads: number; checks: number }[]>`
      select count(distinct a.id)::int as ads, count(k.id)::int as checks
      from core.competitor_ads a left join core.competitor_ad_checks k on k.competitor_ad_id = a.id
      where a.client_id = ${demo.clientId} and a.source = 'meta_api'`;
    expect(row?.ads).toBe(first["ads"]);
    expect(row?.checks).toBe(2 * Number(first["ads"]));
  });

  it("counts a failing pull and fails only when every pull fails", async () => {
    const db = demo.database.db;
    const broken: PullSource = {
      kind: "meta_api",
      state: { kind: "enabled" },
      pull: () => Promise.reject(new Error("Ad Library answered 500")),
    };
    const input = { clientId: demo.clientId, timeZone: "Asia/Kolkata" };
    await expect(pullCompetitorAds({ db, sources: [broken], logger, now: () => NOW }, input)).rejects.toThrow(
      "every competitor ad pull failed",
    );
    const otherId = `${demo.database.prefix}_cmp_other`;
    await createClient(db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    expect(
      await pullCompetitorAds({ db, sources: [broken], logger, now: () => NOW }, { ...input, clientId: otherId }),
    ).toEqual({ skipped: NO_COMPETITORS });
  });
});

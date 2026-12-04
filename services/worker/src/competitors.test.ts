import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { competitorAdAssetRef, createClient, upsertCompetitors } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clientScopedId, seedDemoCompetitors } from "./competitors.ts";
import { createDemoClient, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("demo competitor ads seed", () => {
  let demo: DemoClient;
  let root: string;
  const cleanup: (() => Promise<void>)[] = [];

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    cleanup.push(() => demo.database.close());
    root = await mkdtemp(join(tmpdir(), "cl-competitor-assets-"));
    cleanup.push(() => rm(root, { recursive: true, force: true }));
  });

  afterAll(() => Promise.all(cleanup.map((step) => step())));

  it("loads 4 competitors and 40 captured ads with their checks and assets, once", async () => {
    const assets = localAssetStore(root);
    const data = demoCompetitorData();
    const first = await seedDemoCompetitors({ db: demo.database.db, assets }, { clientId: demo.clientId, data });
    expect(first).toEqual({ competitors: 4, ads: 40, checks: data.checks.length });
    const again = await seedDemoCompetitors({ db: demo.database.db, assets }, { clientId: demo.clientId, data });
    expect(again).toEqual({ competitors: 4, ads: 0, checks: 0 });

    const sql = demo.database.db.$client;
    const rows = await sql<{ name: string; ads: number; running: number; long_runners: number }[]>`
      select c.name, count(a.id)::int as ads,
             count(a.id) filter (where a.status = 'running')::int as running,
             count(a.id) filter (where a.status = 'running' and a.last_seen_active - a.start_date >= 30)::int as long_runners
      from core.competitors c join core.competitor_ads a on a.client_id = c.client_id and a.competitor_id = c.id
      where c.client_id = ${demo.clientId}
      group by c.name order by c.name`;
    expect(rows).toEqual([
      { name: "Cosy Weave", ads: 10, running: 5, long_runners: 2 },
      { name: "Little Nest Store", ads: 10, running: 6, long_runners: 2 },
      { name: "Rival Linen Co", ads: 14, running: 11, long_runners: 3 },
      { name: "Softloom Home", ads: 6, running: 3, long_runners: 1 },
    ]);

    const adId = clientScopedId(demo.clientId, data.ads[0]?.id ?? "");
    const ref = await competitorAdAssetRef(demo.database.db, { clientId: demo.clientId, adId });
    expect(ref).toBe(`competitor-ads/${demo.clientId}/${adId}.png`);
    const stored = await assets.get(ref ?? "");
    expect(stored?.contentType).toBe("image/png");
  });

  it("seeds a second client next to a competitor a marketer already added, without sharing rows", async () => {
    const other = `${demo.clientId.slice(0, -5)}_other`;
    const db = demo.database.db;
    await createClient(db, { client: { slug: other, name: "Other" }, actor: "test" });
    await upsertCompetitors(db, {
      clientId: other,
      rows: [{ name: "Cosy Weave", fbPageId: null, igHandle: null, website: null, source: "manual" }],
    });
    const data = demoCompetitorData();
    const seeded = await seedDemoCompetitors({ db, assets: localAssetStore(root) }, { clientId: other, data });
    expect(seeded).toEqual({ competitors: 4, ads: 40, checks: data.checks.length });
    const demoAd = clientScopedId(demo.clientId, data.ads[0]?.id ?? "");
    expect(await competitorAdAssetRef(db, { clientId: other, adId: demoAd })).toBeNull();
  });
});

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { competitorAdAssetRef } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemoCompetitors } from "./competitors.ts";
import { createDemoClient, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("demo competitor ads seed", () => {
  let demo: DemoClient;
  let root: string;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    root = await mkdtemp(join(tmpdir(), "cl-competitor-assets-"));
  });

  afterAll(async () => {
    await demo.database.close();
    await rm(root, { recursive: true, force: true });
  });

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

    const ad = data.ads[0];
    const ref = await competitorAdAssetRef(demo.database.db, { clientId: demo.clientId, adId: ad?.id ?? "" });
    expect(ref).toBe(`competitor-ads/${demo.clientId}/${ad?.id ?? ""}.png`);
    const stored = await assets.get(ref ?? "");
    expect(stored?.contentType).toBe("image/png");
    expect(
      await competitorAdAssetRef(demo.database.db, { clientId: "demo_home_textiles", adId: ad?.id ?? "" }),
    ).toBeNull();
  });
});

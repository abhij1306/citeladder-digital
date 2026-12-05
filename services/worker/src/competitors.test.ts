import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localAssetStore } from "@citeladder/adapters/asset-store";
import { rulesTagger } from "@citeladder/agent-runtime";
import {
  captureCompetitorAd,
  competitorAdAssetRef,
  competitorAdsBoard,
  competitorIdsByName,
  createClient,
  upsertCompetitors,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { demoCompetitorData } from "@citeladder/mocks-server/competitors";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { tagCompetitorAd } from "./competitors.ts";
import { clientScopedId, seedDemoCompetitors } from "./demo/competitors.ts";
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

  it("reads the board with checks newest first and the check's thresholds, and the agents' view shows only this client's ads", async () => {
    const board = await competitorAdsBoard(demo.database.db, { clientId: demo.clientId, today: "2026-11-30" });
    expect(board.asOf).toBe("2026-11-30");
    expect(board.competitors.map((row) => row.name)).toEqual([
      "Cosy Weave",
      "Little Nest Store",
      "Rival Linen Co",
      "Softloom Home",
    ]);
    expect(board.ads).toHaveLength(40);
    expect(board.thresholds["long_runner_days"]).toBe(30);
    const checked = board.ads.find((ad) => ad.checks.length > 1);
    expect(checked?.checks[0]?.at.getTime()).toBeGreaterThan(checked?.checks[1]?.at.getTime() ?? 0);

    const sql = demo.database.db.$client;
    const counts = await sql.begin(async (tx) => {
      await tx.unsafe(`set local role "agent_ro_${demo.clientId}"; set local search_path to "c_${demo.clientId}"`);
      return tx.unsafe(
        "select count(*)::int as ads, count(*) filter (where status = 'running' and days_running >= 30)::int as long_runners from competitor_ads",
      );
    });
    expect(counts).toEqual([{ ads: 40, long_runners: 8 }]);
  });

  it("tags a newly captured ad once, from its copy, for its own client only", async () => {
    const db = demo.database.db;
    const competitorId = (await competitorIdsByName(db, demo.clientId)).get("Cosy Weave") ?? "";
    const adId = await captureCompetitorAd(db, {
      clientId: demo.clientId,
      capture: {
        competitorId,
        adUrl: "https://www.facebook.com/ads/library/?id=990000000001",
        platform: "instagram",
        format: "image",
        startDate: "2026-11-20",
        copyText: "Rated 4.9 by verified buyers: blankets at flat 25% off.",
        landingUrl: null,
      },
      assetRef: null,
      userId: "6b0d6c1e-9b1f-4c55-8f3e-2a8d4f1c7e90",
      at: new Date("2026-11-30T06:00:00Z"),
    });
    const scope = { db, tagger: rulesTagger };
    expect(await tagCompetitorAd(scope, { clientId: "someone_else", adId })).toEqual({
      skipped: "ad missing or already tagged",
    });
    expect(await tagCompetitorAd(scope, { clientId: demo.clientId, adId })).toEqual({ tagged: "rules", angles: 2 });
    expect(await tagCompetitorAd(scope, { clientId: demo.clientId, adId })).toEqual({
      skipped: "ad missing or already tagged",
    });
    const board = await competitorAdsBoard(db, { clientId: demo.clientId, today: "2026-11-30" });
    expect(board.ads.find((ad) => ad.id === adId)?.tags).toMatchObject({
      angles: ["price", "social_proof"],
      offer: "flat 25% off",
    });
  });
});

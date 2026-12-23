import { formatInrCompact, periodRange, type CheckKey, type Priority } from "@citeladder/core";
import { adDataThrough, clientsOverview, createClient, homeData, revenueTruthData, schema } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, seedOnce, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";
const NOVEMBER = periodRange({ kind: "month", month: "2026-11" }, TZ);
const OCTOBER = periodRange({ kind: "month", month: "2026-10" }, TZ);

type SeedAction = { title: string; priority: Priority; checkKey: CheckKey; impact: number | null };

const SEEDED: readonly SeedAction[] = [
  { title: "Check the Shopping CPA", priority: "high", checkKey: "budget_anomalies", impact: null },
  { title: "Retire Gifting reel v2", priority: "high", checkKey: "creative_fatigue", impact: 900_000 },
  { title: "Move ₹15,000 to Shopping", priority: "high", checkKey: "revenue_truth", impact: 4_065_000 },
  { title: "Cut brand bids", priority: "medium", checkKey: "paid_vs_ai_answers", impact: 103_927 },
  { title: "Write a buying guide", priority: "low", checkKey: "paid_vs_ai_answers", impact: null },
];

describe.skipIf(adminUrl === undefined)("Home and Revenue truth reads on the demo client", () => {
  let demo: DemoClient;
  let runId: string;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await seedOnce(demo, ["ingest_shopify", "ingest_ads", "pull_engines"]);
    const [run] = await demo.database.db
      .insert(schema.agentRuns)
      .values({
        clientId: demo.clientId,
        checkKey: "revenue_truth",
        status: "ok",
        finishedAt: new Date("2026-12-01T00:30:00Z"),
        actionsRaised: 1,
        summary: "Meta claims 58 orders; 41 match Shopify.",
      })
      .returning({ id: schema.agentRuns.id });
    runId = run?.id ?? "";
    await demo.database.db.insert(schema.actions).values(
      SEEDED.map((action, index) => ({
        clientId: demo.clientId,
        checkKey: action.checkKey,
        runId: action.checkKey === "revenue_truth" ? runId : null,
        title: action.title,
        priority: action.priority,
        estImpactPaiseMonth: action.impact,
        impactKind: "revenue" as const,
        confidence: "medium" as const,
        finding: "finding",
        evidence: [],
        reasoning: [],
        proposal: {},
        measurement: {},
        fingerprint: `test:${index}`,
      })),
    );
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("returns November KPIs against October, live campaigns per channel and the largest segments", async () => {
    const home = await homeData(demo.database.db, {
      clientId: demo.clientId,
      timeZone: TZ,
      period: NOVEMBER,
      previous: OCTOBER,
    });
    expect(home.hasOrders).toBe(true);
    expect(formatInrCompact(home.kpis.matchedRevenuePaise)).toBe("₹4.8L");
    expect(home.kpis.matchedOrders).toBe(214);
    expect(Math.round((home.kpis.matchedRevenuePaise / home.previous.matchedRevenuePaise - 1) * 100)).toBe(18);
    expect(home.channels.map((row) => row.channel)).toEqual(["meta_ads", "google_ads", "whatsapp", "email", "social"]);
    expect(home.running.map((row) => [row.platform, row.name, row.revenuePaise])).toEqual([
      ["google", "Shopping: knitted bed cover sets", 11_000_000],
      ["meta", "AC blankets, summer prospecting", 9_600_000],
      ["whatsapp", "Abandoned checkout: WhatsApp", 7_100_000],
      ["email", "Welcome series", 2_900_000],
      ["social", "Cushion cover styling reels", 900_000],
    ]);
    expect(home.segments.map((row) => [row.name, row.size])).toEqual([
      ["Lapsed, 12+ months", 4100],
      ["New subscribers, no order", 3400],
      ["Baby product buyers", 2960],
      ["Repeat buyers", 1380],
      ["Bought a bed cover set, 6–12 months ago", 640],
    ]);
  });

  it("says how far ad data reaches, and nothing for a client without any", async () => {
    const empty = `${demo.database.prefix}_no_ads`;
    await createClient(demo.database.db, { client: { slug: empty, name: "No ad data" }, actor: "test" });
    expect(await adDataThrough(demo.database.db, demo.clientId)).toBe("2026-11-30");
    expect(await adDataThrough(demo.database.db, empty)).toBeNull();
  });

  it("dates ad data by the live platform that is furthest behind, and leaves out one with nothing live", async () => {
    const { db, prefix } = demo.database;
    const slug = `${prefix}_behind`;
    await createClient(db, { client: { slug, name: "Behind" }, actor: "test" });
    const clean = sql.identifier(`c_${slug}`);
    await db.execute(sql`
      insert into ${clean}.campaigns (platform, campaign_id, name, status)
      values ('meta', 'm', 'Meta', 'live'), ('google', 'g', 'Google', 'live')`);
    await db.execute(sql`
      insert into ${clean}.ad_daily (date, platform, campaign_id, ad_id, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise)
      values ('2026-11-27', 'meta', 'm', 'm1', 100, 1, 1, 0, 0), ('2026-11-30', 'google', 'g', 'g1', 100, 1, 1, 0, 0)`);
    expect(await adDataThrough(db, slug)).toBe("2026-11-27");
    await db.execute(sql`update ${clean}.campaigns set status = 'paused' where platform = 'meta'`);
    expect(await adDataThrough(db, slug)).toBe("2026-11-30");
  });

  it("puts every client side by side with its own numbers and open problems", async () => {
    const { db } = demo.database;
    const quiet = `${demo.database.prefix}_quiet`;
    await createClient(db, { client: { slug: quiet, name: "Quiet" }, actor: "test" });
    await db.insert(schema.connections).values({
      clientId: quiet,
      kind: "shopify",
      method: "airbyte",
      externalRef: "quiet.example",
      state: "attention",
    });
    const scope = { timeZone: TZ, period: NOVEMBER, previous: OCTOBER };
    const [busy, empty, leads] = await clientsOverview(db, [
      { ...scope, clientId: demo.clientId, businessModel: "ecommerce" },
      { ...scope, clientId: quiet, businessModel: "ecommerce" },
      { ...scope, clientId: quiet, businessModel: "lead_gen" },
    ]);
    expect(busy).toMatchObject({
      clientId: demo.clientId,
      adsThrough: "2026-11-30",
      results: { hasOrders: true, kpis: { matchedOrders: 214 } },
    });
    expect(busy?.highPriority).toBe(SEEDED.filter((action) => action.priority === "high").length);
    expect(empty).toMatchObject({
      results: { hasOrders: false, kpis: { spendPaise: null } },
      adsThrough: null,
      highPriority: 0,
      brokenConnections: 1,
    });
    expect(leads?.results).toMatchObject({ model: "lead_gen", hasLeads: false, kpis: { costPerLeadPaise: null } });
  });

  it("ranks Actions to review by estimated impact, unknown impact last, and sums only the estimates", async () => {
    const home = await homeData(demo.database.db, {
      clientId: demo.clientId,
      timeZone: TZ,
      period: NOVEMBER,
      previous: OCTOBER,
    });
    expect(home.review).toMatchObject({ open: 5, estimated: 3, impactPaise: 5_068_927 });
    expect(home.review.top.map((action) => action.title)).toEqual([
      "Move ₹15,000 to Shopping",
      "Retire Gifting reel v2",
      "Cut brand bids",
    ]);
  });

  it("returns the revenue truth totals, the latest revenue truth summary and its open Action", async () => {
    const truth = await revenueTruthData(demo.database.db, { clientId: demo.clientId, timeZone: TZ, period: NOVEMBER });
    expect({
      shopify: [formatInrCompact(truth.totals.shopifyRevenuePaise), truth.totals.shopifyOrders],
      claimed: formatInrCompact(truth.totals.claimedRevenuePaise ?? Number.NaN),
      overClaimed: truth.totals.overClaimedOrders,
      noCampaign: truth.totals.unmatched.reduce((sum, row) => sum + row.orders, 0),
    }).toEqual({ shopify: ["₹9.6L", 402], claimed: "₹6.1L", overClaimed: 38, noCampaign: 188 });
    expect(truth.channels.map((row) => [row.channel, row.claimedOrders, row.orders])).toEqual([
      ["meta_ads", 168, 96],
      ["google_ads", 82, 61],
      ["whatsapp", 31, 31],
      ["email", 24, 22],
      ["social", null, 4],
    ]);
    expect(truth.summary?.text).toBe("Meta claims 58 orders; 41 match Shopify.");
    expect(truth.summary?.actionIds).toHaveLength(1);
  });

  it("reads nothing of the demo client through another client", async () => {
    const otherId = `${demo.database.prefix}_other`;
    await createClient(demo.database.db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    const scope = { clientId: otherId, timeZone: TZ, period: NOVEMBER };
    const [home, truth] = await Promise.all([
      homeData(demo.database.db, { ...scope, previous: OCTOBER }),
      revenueTruthData(demo.database.db, scope),
    ]);
    expect(home).toMatchObject({ hasOrders: false, running: [], segments: [], review: { open: 0, top: [] } });
    expect(home.kpis.spendPaise).toBeNull();
    expect(truth).toMatchObject({ hasOrders: false, summary: null, totals: { shopifyOrders: 0, unmatched: [] } });
    expect(truth.totals.claimedRevenuePaise).toBeNull();
  });
});

import { formatInrCell, periodRange } from "@citeladder/core";
import {
  cleanTablesFor,
  createClient,
  creativesData,
  creativeBriefState,
  productCosts,
  productsData,
  schema,
  writeProductCosts,
} from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoClient, runInline, seedOnce, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";
const NOVEMBER = periodRange({ kind: "month", month: "2026-11" }, TZ);
const ZOLA = "8000000109";
const PATHWAY = "8000000108";

function action(
  clientId: string,
  fields: { checkKey: "profit_by_product" | "creative_fatigue"; proposal: { type: string } & Record<string, unknown> },
) {
  return {
    clientId,
    checkKey: fields.checkKey,
    title: `Action ${JSON.stringify(fields.proposal)}`,
    priority: "high" as const,
    estImpactPaiseMonth: null,
    impactKind: "revenue" as const,
    confidence: "medium" as const,
    finding: "finding",
    evidence: [{ source: "sql", snapshot: [{ creative: "meta:120000004001" }] }],
    reasoning: [],
    proposal: fields.proposal,
    measurement: fields.proposal.type === "pause_ads" ? { params: { product_ids: [ZOLA] } } : {},
    fingerprint: `test:${JSON.stringify(fields.proposal)}`,
  };
}

describe.skipIf(adminUrl === undefined)("Products and Creatives reads on the demo client", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await seedOnce(demo, ["ingest_shopify", "ingest_ads", "pull_engines"]);
    await demo.database.db
      .insert(schema.actions)
      .values([
        action(demo.clientId, { checkKey: "profit_by_product", proposal: { type: "pause_ads", targets: ["meta:1"] } }),
        action(demo.clientId, { checkKey: "profit_by_product", proposal: { type: "fix_price", product_id: PATHWAY } }),
        action(demo.clientId, { checkKey: "creative_fatigue", proposal: { type: "creative_brief", brief: "b" } }),
      ]);
  }, 180_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("returns November margin after ads per product with the Actions that name a product", async () => {
    const products = await productsData(demo.database.db, { clientId: demo.clientId, timeZone: TZ, period: NOVEMBER });
    expect(products.hasProducts).toBe(true);
    expect(products.costs).toEqual({ products: 9, sheet: 0, missing: 0 });
    expect(products.rows.map((row) => formatInrCell(row.marginPaise ?? Number.NaN))).toEqual([
      "₹58,000",
      "₹49,000",
      "₹41,000",
      "₹38,000",
      "₹33,000",
      "₹14,000",
      "₹6,000",
      "−₹4,000",
      "−₹6,200",
    ]);
    expect(products.rows.find((row) => row.productId === ZOLA)).toMatchObject({ stock: 3 });
    expect(products.lowStockUnits).toBe(10);
    expect(products.priceMismatches).toBeNull();
    expect(products.actions.map((row) => [row.type, row.productId]).toSorted()).toEqual([
      ["fix_price", PATHWAY],
      ["pause_ads", ZOLA],
    ]);
  });

  it("writes uploaded costs that a full refresh keeps, and drops creative days no ad backs", async () => {
    const before = await productCosts(demo.database.db, demo.clientId);
    expect(before).toHaveLength(9);
    const written = await writeProductCosts(demo.database.db, {
      clientId: demo.clientId,
      costs: [{ productId: ZOLA, costPaise: 123_450 }],
    });
    expect(written).toEqual({ kind: "written", updated: 1 });
    await expect(
      writeProductCosts(demo.database.db, {
        clientId: demo.clientId,
        costs: [
          { productId: PATHWAY, costPaise: 1 },
          { productId: "missing", costPaise: 1 },
        ],
      }),
    ).resolves.toEqual({ kind: "unknown", productIds: ["missing"] });
    const tables = cleanTablesFor(demo.clientId);
    const stale = { platform: "meta" as const, creativeId: "120000004001", date: "2020-01-01" };
    await demo.database.db
      .insert(tables.creativeDaily)
      .values({ ...stale, spendPaise: 1, impressions: 1, clicks: 0, ctr: 0 });
    await demo.database.db.delete(schema.rawReads);
    await runInline(demo, { names: ["refresh"] });
    const left = await demo.database.db
      .select({ date: tables.creativeDaily.date })
      .from(tables.creativeDaily)
      .where(eq(tables.creativeDaily.date, stale.date));
    expect(left).toEqual([]);
    const [row] = await demo.database.db
      .select({ cost: tables.products.costPaise, source: tables.products.costSource })
      .from(tables.products)
      .where(eq(tables.products.productId, ZOLA));
    expect(row).toEqual({ cost: 123_450, source: "sheet" });
    const pathway = await demo.database.db
      .select({ cost: tables.products.costPaise, source: tables.products.costSource })
      .from(tables.products)
      .where(eq(tables.products.productId, PATHWAY));
    expect(pathway).toEqual([{ cost: 594_587, source: "shopify" }]);
  }, 60_000);

  it("returns seven weeks of creative health ending on the last ad day, with fatigue Actions", async () => {
    const creatives = await creativesData(demo.database.db, demo.clientId);
    expect(creatives.hasCreatives).toBe(true);
    expect(creatives.windowEnd).toBe("2026-12-01");
    expect(creatives.dropPct).toBe(30);
    expect(creatives.rows.every((row) => row.weeklyClicks.length === 7)).toBe(true);
    expect(creatives.rows.map((row) => [row.ref, row.format])).toEqual([
      ["google:5100001001", "Shopping"],
      ["meta:120000004004", "Video"],
      ["meta:120000004003", "Image"],
      ["meta:120000004001", "Video"],
      ["meta:120000004005", "Image"],
      ["meta:120000004002", "Carousel"],
      ["google:5100001004", "Video"],
      ["google:5100001003", "Video"],
      ["google:5100001002", "Search"],
    ]);
    const reel = creatives.rows.find((row) => row.ref === "meta:120000004004");
    const ctr = (week: number) => (reel?.weeklyClicks[week] ?? 0) / (reel?.weeklyImpressions[week] ?? 1);
    expect([ctr(0), ctr(6)].map((value) => value.toFixed(3))).toEqual(["0.022", "0.013"]);
    expect(creatives.actions).toEqual([
      expect.objectContaining({ type: "creative_brief", creative: "meta:120000004001" }),
    ]);
    expect(await creativeBriefState(demo.database.db, demo.clientId)).toEqual({
      kind: "open",
      actionId: creatives.actions[0]?.id,
    });
  });

  it("reads nothing of the demo client through another client", async () => {
    const otherId = `${demo.database.prefix}_other`;
    await createClient(demo.database.db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    const [products, creatives, brief] = await Promise.all([
      productsData(demo.database.db, { clientId: otherId, timeZone: TZ, period: NOVEMBER }),
      creativesData(demo.database.db, otherId),
      creativeBriefState(demo.database.db, otherId),
    ]);
    expect(products).toMatchObject({ hasProducts: false, rows: [], actions: [], summary: null });
    expect(creatives).toMatchObject({ hasCreatives: false, windowEnd: null, rows: [], actions: [] });
    expect(brief).toEqual({ kind: "ready" });
    await demo.database.db.insert(schema.agentRuns).values({ clientId: otherId, checkKey: "creative_fatigue" });
    expect(await creativeBriefState(demo.database.db, otherId)).toEqual({ kind: "running" });
    await demo.database.db.update(schema.checks).set({ enabled: false }).where(eq(schema.checks.clientId, otherId));
    expect(await creativeBriefState(demo.database.db, otherId)).toEqual({ kind: "disabled" });
  });
});

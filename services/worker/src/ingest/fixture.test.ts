import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { countRaw } from "../raw.ts";
import { createDemoClient, demoDeps, type DemoClient } from "../test-support.ts";

const adminUrl = testDatabaseUrl();

describe.skipIf(adminUrl === undefined)("fixture ingestor", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  }, 120_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("loads the demo client into raw tables in Airbyte shape, the same counts on every run", async () => {
    const expected = {
      shopify__orders: 3_465,
      shopify__products: 9,
      shopify__customers: 18_420,
      shopify__inventory_items: 9,
      facebook_marketing__campaigns: 2,
      facebook_marketing__ads: 5,
      facebook_marketing__ad_creatives: 5,
      facebook_marketing__ads_insights: 5 * 395,
      google_ads__campaign: 3 * 395,
      google_ads__ad_group_ad: 4 * 395,
    };
    const { ingestor } = demoDeps(demo);
    const ingestBoth = async () => {
      const shopify = await ingestor.ingest({ clientId: demo.clientId, target: "shopify" });
      const ads = await ingestor.ingest({ clientId: demo.clientId, target: "ads" });
      return [shopify, ads];
    };

    const first = await ingestBoth();
    const again = await ingestBoth();

    expect(first).toEqual(again);
    expect(first.flatMap((result) => (result.kind === "loaded" ? Object.entries(result.streams) : []))).toEqual(
      Object.entries(expected),
    );
    const stored = await Promise.all(
      Object.keys(expected).map(async (table) => {
        const [source = "", stream = ""] = table.split("__");
        return [table, await countRaw(demo.database.db, demo.clientId, { source, stream })] as const;
      }),
    );
    expect(Object.fromEntries(stored)).toEqual(expected);
  }, 120_000);

  it("skips clients without a fixture", async () => {
    const { ingestor } = demoDeps(demo);
    await expect(ingestor.ingest({ clientId: "other_client", target: "shopify" })).resolves.toEqual({
      kind: "skipped",
      reason: "no fixture for client",
    });
  });
});

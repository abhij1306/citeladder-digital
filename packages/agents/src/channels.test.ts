import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadCheck, MEASUREMENT_QUERIES_DIR } from "./catalog.ts";

const adminUrl = testDatabaseUrl();

const MARKETPLACE_SALES = [
  "insert into campaigns (platform, campaign_id, name, status, daily_budget_paise, utm_campaign) values ('amazon_ads', '310000000001', 'SP | Zig Zag Kelp Brown | manual', 'ENABLED', 150000, 'ac_blankets_summer_prospecting')",
  "insert into ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise, product_id) select 'amazon_ads', '310000000001', '320000000001', date '2026-11-16' + g, 113000, 9400, 80, 3, 3749700, '8000000103' from generate_series(1, 14) g",
  "insert into orders (order_id, created_at, total_paise, financial_status, utm_source, utm_campaign, channel) select 'amz-' || g, timestamptz '2026-11-17 06:00:00+00' + (g % 14) * interval '1 day', 1249900, 'paid', 'meta', 'ac_blankets_summer_prospecting', 'amazon' from generate_series(1, 40) g",
  "insert into order_lines (order_id, line_no, product_id, qty, price_paise) select order_id, 1, '8000000103', 1, total_paise from orders where channel = 'amazon'",
  "insert into marketplace_fees (fee_id, channel, order_id, line_no, posted_at, commission_paise) select 'fee-' || order_id, 'amazon', order_id, 1, created_at, 212483 from orders where channel = 'amazon'",
];

describe.skipIf(adminUrl === undefined)("revenue truth with marketplace sales in the warehouse", () => {
  let database: TestDatabase;
  let sql: postgres.Sql;
  const slug = "revenue_truth_channels";

  const inClient = <T>(work: (tx: postgres.TransactionSql) => Promise<T>) =>
    sql.begin(async (tx) => {
      await tx.unsafe(`set local search_path to "c_${slug}"`);
      await tx.unsafe("set local timezone to 'Asia/Kolkata'");
      return work(tx);
    });

  async function revenueTruthReads(): Promise<readonly unknown[]> {
    const check = await loadCheck("revenue_truth");
    const scenario = check.scenarios.find((candidate) => candidate.kind === "positive");
    const queries = (scenario?.calls ?? []).flatMap((call) =>
      call.tool === "sql.query" && typeof call.arguments["sql"] === "string" ? [call.arguments["sql"]] : [],
    );
    const measured = await readFile(join(MEASUREMENT_QUERIES_DIR, "matched_rev_by_campaign.sql"), "utf8");
    return inClient(async (tx) => [
      ...(await Promise.all(queries.map((query) => tx.unsafe(query)))),
      await tx.unsafe(measured, [
        "2026-11-17",
        "2026-12-01",
        { campaigns: ["meta:120000001001", "amazon_ads:310000000001"] },
      ]),
    ]);
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    sql = postgres(database.url, { max: 1, onnotice: () => undefined });
    await createClient(database.db, { client: { slug, name: "Revenue truth channels" }, actor: "test" });
    const check = await loadCheck("revenue_truth");
    const fixture = check.scenarios.find((candidate) => candidate.kind === "positive")?.fixture ?? [];
    await inClient(async (tx) => {
      for (const statement of fixture) await tx.unsafe(statement);
    });
  });

  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await database.close();
  });

  it("returns the same claims, matched orders and matched revenue after Amazon sales and their attributed ad sales arrive", async () => {
    const before = await revenueTruthReads();
    await inClient(async (tx) => {
      for (const statement of MARKETPLACE_SALES) await tx.unsafe(statement);
    });
    const after = await revenueTruthReads();
    expect(before.length).toBeGreaterThan(1);
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toContain("amazon");
  });
});

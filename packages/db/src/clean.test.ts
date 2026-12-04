import { readFileSync } from "node:fs";
import { sql } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cleanMigrationList, cleanSchemaName, cleanTablesFor } from "./clean.ts";
import { createClient } from "./clients.ts";
import { runMigrations } from "./connection.ts";
import { createTestDatabase, pgErrorCode, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const PERMISSION_DENIED = "42501";
const CHECK_VIOLATION = "23514";
const FIXTURE = readFileSync(new URL("../test/clean-fixture.sql", import.meta.url), "utf8");
const NOVEMBER = `'2026-11-01', '2026-12-01'`;

describe.skipIf(adminUrl === undefined)("clean schema and views", () => {
  let database: TestDatabase;
  let probe: postgres.Sql;
  let a: string;
  let b: string;

  async function rowsOf(query: string, role?: string): Promise<unknown[]> {
    return probe.begin(async (tx) => {
      if (role !== undefined) await tx.unsafe(`set local role "${role}"`);
      const [result] = await tx.unsafe<{ rows: unknown[] }[]>(
        `select coalesce(json_agg(t), '[]'::json) as rows from (${query}) t`,
      );
      return result?.rows ?? [];
    });
  }

  async function failureOf(query: string, role?: string): Promise<string> {
    try {
      await probe.begin(async (tx) => {
        if (role !== undefined) await tx.unsafe(`set local role "${role}"`);
        await tx.unsafe(query);
      });
      return "none";
    } catch (error) {
      return pgErrorCode(error);
    }
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    probe = postgres(database.url, { max: 1, onnotice: () => undefined });
    a = `${database.prefix}_a`;
    b = `${database.prefix}_b`;
    await createClient(database.db, { client: { slug: a, name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: b, name: "Client B" }, actor: "test" });
    await probe.unsafe(FIXTURE.replaceAll("c_template", cleanSchemaName(a))).simple();
  });

  afterAll(async () => {
    await probe.end({ timeout: 5 });
    await database.close();
  });

  it("creates every Drizzle clean table with the same columns", async () => {
    const tables = Object.values(cleanTablesFor(a)).map((table) => getTableConfig(table));
    const columns = await rowsOf(
      `select table_name, array_agg(column_name::text order by column_name) as columns
       from information_schema.columns where table_schema = '${cleanSchemaName(a)}'
       and table_name in (select tablename from pg_tables where schemaname = '${cleanSchemaName(a)}')
       group by table_name order by table_name`,
    );
    expect(columns).toEqual(
      tables
        .map((table) => ({ table_name: table.name, columns: table.columns.map((column) => column.name).toSorted() }))
        .toSorted((left, right) => left.table_name.localeCompare(right.table_name)),
    );
  });

  it("records applied clean migrations, is idempotent and drops retired views", async () => {
    await probe.unsafe(`create view "c_${a}".v_retired as select 1 as one`);
    await runMigrations(database.db);
    expect(await failureOf(`select * from "c_${a}".v_retired`)).toBe("42P01");
    const ledger = await database.db.execute(
      sql`select tag from core.clean_migrations where client_id = ${a} order by tag`,
    );
    expect(ledger.map((row) => row["tag"])).toEqual(cleanMigrationList().map((migration) => migration.tag));
  });

  it("sums home KPIs for the IST period, excluding cancelled and refunded orders", async () => {
    expect(await rowsOf(`select * from "c_${a}".v_home_kpis(${NOVEMBER})`)).toEqual([
      {
        orders: 6,
        revenue_paise: 1_880_000,
        matched_orders: 3,
        matched_revenue_paise: 1_530_000,
        ad_spend_paise: 400_000,
        message_cost_paise: 40_000,
        spend_paise: 440_000,
        return_on_spend: 1_530_000 / 440_000,
        new_contacts: 1,
      },
    ]);
  });

  it("estimates over-claimed orders as ad claims minus orders that landed from paid platforms", async () => {
    expect(await rowsOf(`select * from "c_${a}".v_revenue_truth(${NOVEMBER})`)).toEqual([
      {
        shopify_orders: 6,
        shopify_revenue_paise: 1_880_000,
        matched_orders: 3,
        matched_revenue_paise: 1_530_000,
        claimed_orders: 5.5,
        claimed_revenue_paise: 2_950_000,
        ad_claimed_orders: 4.5,
        paid_landed_orders: 3,
        over_claimed_orders: 2,
        unmatched_by_source: {
          direct: { orders: 2, revenue_paise: 250_000 },
          organic: { orders: 1, revenue_paise: 100_000 },
        },
      },
    ]);
  });

  it("reports orders without an attribution row as unattributed, not direct", async () => {
    expect(
      await rowsOf(
        `select shopify_orders, unmatched_by_source from "c_${a}".v_revenue_truth('2026-08-01', '2026-09-01')`,
      ),
    ).toEqual([{ shopify_orders: 1, unmatched_by_source: { unattributed: { orders: 1, revenue_paise: 90_000 } } }]);
  });

  it("summarises every channel with reach from Meta and social posts and leaves unmeasured values null", async () => {
    const none = {
      spend_paise: null,
      impressions: null,
      reach: null,
      sent: null,
      clicks: null,
      orders: 0,
      revenue_paise: 0,
    };
    const unclaimed = { claimed_orders: null, claimed_revenue_paise: null };
    expect(await rowsOf(`select * from "c_${a}".v_channel_summary(${NOVEMBER})`)).toEqual([
      {
        channel: "meta_ads",
        spend_paise: 300_000,
        impressions: 10_000,
        reach: 8_000,
        sent: null,
        clicks: 200,
        orders: 1,
        revenue_paise: 1_200_000,
        claimed_orders: 3,
        claimed_revenue_paise: 2_500_000,
      },
      {
        channel: "google_ads",
        spend_paise: 100_000,
        impressions: 5_000,
        reach: null,
        sent: null,
        clicks: 100,
        orders: 1,
        revenue_paise: 180_000,
        claimed_orders: 1.5,
        claimed_revenue_paise: 300_000,
      },
      {
        channel: "whatsapp",
        spend_paise: 40_000,
        impressions: null,
        reach: null,
        sent: 500,
        clicks: 60,
        orders: 1,
        revenue_paise: 150_000,
        claimed_orders: 1,
        claimed_revenue_paise: 150_000,
      },
      { channel: "email", ...none, ...unclaimed },
      { channel: "social", ...none, reach: 1_200, clicks: 30, ...unclaimed },
    ]);
  });

  it("allocates campaign spend to products and leaves margin unknown without a cost", async () => {
    expect(
      await rowsOf(
        `select product_id, units, revenue_paise, ad_spend_paise, margin_paise, return_rate from "c_${a}".v_product_margin(${NOVEMBER})`,
      ),
    ).toEqual([
      {
        product_id: "p1",
        units: 1,
        revenue_paise: 1_200_000,
        ad_spend_paise: 300_000,
        margin_paise: 300_000,
        return_rate: 0,
      },
      {
        product_id: "p2",
        units: 4,
        revenue_paise: 480_000,
        ad_spend_paise: 100_000,
        margin_paise: -68_800,
        return_rate: 0,
      },
      { product_id: "p3", units: 1, revenue_paise: 200_000, ad_spend_paise: 0, margin_paise: null, return_rate: 0.5 },
    ]);
  });

  it("leaves ad spend and margin unknown in a period without ad data", async () => {
    expect(
      await rowsOf(
        `select product_id, units, ad_spend_paise, margin_paise from "c_${a}".v_product_margin('2026-08-01', '2026-09-01')`,
      ),
    ).toEqual([
      { product_id: "p1", units: 1, ad_spend_paise: null, margin_paise: null },
      { product_id: "p2", units: 0, ad_spend_paise: null, margin_paise: null },
      { product_id: "p3", units: 0, ad_spend_paise: null, margin_paise: null },
    ]);
  });

  it("returns weekly impressions and clicks per creative with impressions in the window", async () => {
    expect(
      await rowsOf(
        `select creative_id, spend_paise, impressions, clicks, weekly_impressions, weekly_clicks
        from "c_${a}".v_creative_health('2026-12-01', 3)`,
      ),
    ).toEqual([
      {
        creative_id: "cr1",
        spend_paise: 30_000,
        impressions: 3_000,
        clicks: 45,
        weekly_impressions: [1000, 1000, 1000],
        weekly_clicks: [20, 15, 10],
      },
    ]);
  });

  it("lists segments by size", async () => {
    expect(await rowsOf(`select segment_id, size from "c_${a}".v_segment_summary`)).toEqual([
      { segment_id: "baby", size: 2960 },
      { segment_id: "repeat", size: 1380 },
    ]);
  });

  it("lets the agent role read its own views and nothing of another client", async () => {
    const roleA = `agent_ro_${a}`;
    expect(await rowsOf(`select orders from "c_${a}".v_home_kpis(${NOVEMBER})`, roleA)).toEqual([{ orders: 6 }]);
    expect(await rowsOf(`select count(*) as n from "c_${a}".product_returns_90d`, roleA)).toHaveLength(1);
    expect(await failureOf(`select * from "c_${b}".v_home_kpis(${NOVEMBER})`, roleA)).toBe(PERMISSION_DENIED);
    expect(await failureOf(`select * from "c_${b}".orders`, roleA)).toBe(PERMISSION_DENIED);
  });

  it("refuses a contact key that is not a SHA-256 hex hash", async () => {
    expect(
      await failureOf(`insert into "c_${a}".contacts (contact_key) values ('customer10001@example.invalid')`),
    ).toBe(CHECK_VIOLATION);
  });

  it("refuses non-finite platform claims and negative budgets", async () => {
    const adRow = (orders: string) =>
      `insert into "c_${a}".ad_daily (platform, campaign_id, ad_id, date, spend_paise, impressions, clicks, platform_orders, platform_revenue_paise)
       values ('meta', 'm1', 'a9', '2026-11-09', 0, 0, 0, '${orders}', 0)`;
    expect(await failureOf(adRow("NaN"))).toBe(CHECK_VIOLATION);
    expect(await failureOf(adRow("Infinity"))).toBe(CHECK_VIOLATION);
    expect(
      await failureOf(
        `insert into "c_${a}".campaigns (platform, campaign_id, name, status, daily_budget_paise) values ('meta', 'm9', 'x', 'ACTIVE', -1)`,
      ),
    ).toBe(CHECK_VIOLATION);
  });
});

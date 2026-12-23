import { amazonSpCredentialsFromEnv, openAmazonSp } from "@citeladder/adapters/amazon-sp";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { addConnection, cleanTablesFor } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { generateMarketplaceDemo } from "@citeladder/mocks-server/marketplaces";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, runInline, type DemoClient } from "../test-support.ts";
import {
  AMAZON_SP_NOT_CONFIGURED,
  feeBucket,
  ingestAmazonSp,
  mergeFees,
  NO_AMAZON_SP_CONNECTION,
  refundFees,
  shipmentFees,
  type AmazonSpConnect,
} from "./amazon-sp.ts";

const adminUrl = testDatabaseUrl();
const ORIGIN = "http://mocks.test";
const SELLER = "A2DEMOSELLER01";
const ORDERS_SINCE = new Date("2026-10-31T18:30:00Z");

type Respond = (path: string) => Response | null;

async function mockConnect(respond: Respond = () => null): Promise<AmazonSpConnect> {
  const app = createApp();
  await app.request("/_admin/scenario/demo", { method: "POST" });
  const credentials = amazonSpCredentialsFromEnv(
    {
      AMAZON_SP_API_BASE: `${ORIGIN}/amazon-sp`,
      AMAZON_SP_LWA_URL: `${ORIGIN}/amazon-sp/auth/o2/token`,
      AMAZON_SP_CLIENT_ID: "test-client",
      AMAZON_SP_CLIENT_SECRET: "test-secret",
      AMAZON_SP_REFRESH_TOKEN_DEMO: "test-refresh",
    },
    "demo",
  );
  if (credentials === null) throw new Error("not configured");
  const settings = {
    fetch: async (url: string, init?: RequestInit) => respond(new URL(url).pathname) ?? app.request(url, init),
    logger: createLogger("amazon-sp-ingest-test", () => undefined),
    retry: NO_WAIT,
  };
  return ({ sellerId }) =>
    () =>
      openAmazonSp(credentials, { sellerId, settings });
}

describe("Amazon fee mapping", () => {
  it("adds up fee rows that share a fee id instead of writing the id twice", () => {
    const row = {
      ...shipmentFees([{ type: "Commission", paise: -100 }]),
      feeId: "amzn:403-1:adj:refund:2026-11-20T06:00:00.000Z",
      channel: "amazon" as const,
      orderId: null,
      lineNo: null,
      settlementRef: "G1",
      postedAt: new Date("2026-11-20T06:00:00Z"),
    };
    expect(mergeFees([row, row, { ...row, feeId: "other" }]).map((fee) => [fee.feeId, fee.commissionPaise])).toEqual([
      [row.feeId, 200],
      ["other", 100],
    ]);
  });

  it("sorts fee types into commission, shipping, tax and fixed fees as positive costs", () => {
    expect(
      ["Commission", "FBAWeightBasedFee", "ShippingChargeback", "CommissionTax", "IGST", "FixedClosingFee"].map(
        feeBucket,
      ),
    ).toEqual([
      "commissionPaise",
      "shippingPaise",
      "shippingPaise",
      "taxOnFeesPaise",
      "taxOnFeesPaise",
      "fixedFeePaise",
    ]);
    expect(
      shipmentFees([
        { type: "Commission", paise: -3_000 },
        { type: "FixedClosingFee", paise: -6_100 },
        { type: "FBAWeightBasedFee", paise: -9_000 },
        { type: "CommissionTax", paise: -540 },
      ]),
    ).toEqual({
      commissionPaise: 3_000,
      fixedFeePaise: 6_100,
      shippingPaise: 9_000,
      returnsPaise: 0,
      adDeductionPaise: 0,
      taxOnFeesPaise: 540,
    });
    expect(
      refundFees([
        { type: "Commission", paise: 2_100 },
        { type: "RefundCommission", paise: -420 },
      ]).returnsPaise,
    ).toBe(0);
    expect(
      refundFees([
        { type: "Commission", paise: 2_100 },
        { type: "ShippingChargeback", paise: -9_000 },
      ]).returnsPaise,
    ).toBe(6_900);
  });
});

describe.skipIf(adminUrl === undefined)("ingest_amazon_sp writer", () => {
  let demo: DemoClient;
  let connect: AmazonSpConnect;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    connect = await mockConnect();
    await runInline(demo, { names: ["ingest_shopify"] });
    const confirmed = generateMarketplaceDemo().productMap.filter(
      (row) => row.channel === "amazon" && row.matchStatus === "confirmed",
    );
    await demo.database.db
      .insert(cleanTablesFor(demo.clientId).productChannelMap)
      .values(confirmed.map((row) => ({ ...row })));
  }, 60_000);

  afterAll(() => demo.database.close());

  const ingest = (now: Date = new Date("2026-12-04T06:30:00Z")) =>
    ingestAmazonSp(
      { db: demo.database.db, connect, now: () => now },
      { clientId: demo.clientId, ordersSince: ORDERS_SINCE, settlementsSince: ORDERS_SINCE },
    );

  it("skips a client without an Amazon connection, then one without settings", async () => {
    expect(await ingest()).toEqual({ skipped: NO_AMAZON_SP_CONNECTION });
    await addConnection(demo.database.db, {
      clientId: demo.clientId,
      kind: "amazon_sp",
      externalRef: SELLER,
      method: "api",
      scopes: ["read"],
    });
    const deps = { ...demoDeps(demo), enqueue: () => Promise.resolve(), followUp: () => Promise.resolve() };
    expect(
      await runJob(deps, {
        name: "ingest_amazon_sp",
        id: "amazon-test",
        payload: { clientId: demo.clientId },
        retried: false,
      }),
    ).toEqual({ skipped: AMAZON_SP_NOT_CONFIGURED });
  });

  it("fills orders, lines, fees and listings for the demo client once, with no buyer personal data", async () => {
    const first = await ingest();
    expect(first).toEqual({
      sellers: 1,
      orders: 187,
      ordersPending: 0,
      lines: 187,
      linesUnmatched: 0,
      lineFees: 188,
      settlementFees: 3,
      listings: 8,
      listingsUnmatched: 1,
      newChannelProducts: 1,
      listingsGone: 0,
    });
    expect(await ingest()).toEqual({ ...first, newChannelProducts: 0 });

    const sql = demo.database.db.$client;
    const schema = sql(`c_${demo.clientId}`);
    const [orders] = await sql<{ orders: number; revenue: number; buyerFree: number; regions: number }[]>`
      select count(*)::int as orders, sum(total_paise)::bigint::float8 as revenue,
        count(*) filter (where customer_key is null and landing_site is null and referrer_domain is null)::int as "buyerFree",
        count(region_state)::int as regions
      from ${schema}.orders where channel = 'amazon'`;
    const demoAmazon = generateMarketplaceDemo().orders.filter((order) => order.channel === "amazon");
    expect(orders).toEqual({
      orders: 187,
      revenue: demoAmazon.reduce((total, order) => total + order.pricePaise * order.qty, 0),
      buyerFree: 187,
      regions: 187,
    });

    const demoFees = generateMarketplaceDemo().fees.filter((fee) => fee.channel === "amazon");
    const [fees] = await sql<{ commission: number; returns: number; ads: number; unlinked: number }[]>`
      select sum(commission_paise) filter (where order_id is not null)::float8 as commission,
        sum(returns_paise)::float8 as returns, sum(ad_deduction_paise)::float8 as ads,
        count(*) filter (where order_id is null)::int as unlinked
      from ${schema}.marketplace_fees where channel = 'amazon'`;
    expect(fees).toMatchObject({
      commission: demoFees.reduce((total, fee) => total + fee.commissionPaise, 0),
      returns: 7_320,
      unlinked: 3,
    });
    expect(fees?.ads).toBeGreaterThan(0);

    const listings = await sql<{ product_id: string; stock: number; status: string; image_count: number }[]>`
      select product_id, stock, status, image_count from ${schema}.listings where channel = 'amazon' order by stock`;
    expect(listings).toHaveLength(8);
    expect(listings[0]).toMatchObject({ stock: 12, status: "active", image_count: 7 });
    const [bundle] = await sql<{ match_status: string }[]>`
      select match_status from ${schema}.product_channel_map where channel = 'amazon' and channel_product_id = 'B0DHTBNDL1'`;
    expect(bundle?.match_status).toBe("unmatched");

    const [leaks] = await sql<{ rows: number }[]>`
      select count(*)::int as rows from (
        select row_to_json(o)::text as t from ${schema}.orders o where channel = 'amazon'
        union all select row_to_json(l)::text from ${schema}.order_lines l
        union all select row_to_json(f)::text from ${schema}.marketplace_fees f
        union all select row_to_json(m)::text from ${schema}.listings m
      ) as stored where t like '%@%' or t ~ '"1[0-9]{5}"'`;
    expect(leaks?.rows).toBe(0);
  });

  it("writes a settlement of 6,000 fees, more than one statement can carry", async () => {
    const settlement = Array.from({ length: 6_000 }, (_, at) => ({
      invoiceId: `INV-${at}`,
      postedDate: "2026-11-20T06:00:00Z",
      transactionValue: { CurrencyCode: "INR", CurrencyAmount: -1 },
    }));
    const events = {
      ShipmentEventList: [],
      RefundEventList: [],
      ServiceFeeEventList: [],
      ProductAdsPaymentEventList: settlement,
    };
    const large = await mockConnect((path) =>
      path.endsWith("/financialEvents") ? Response.json({ payload: { FinancialEvents: events } }) : null,
    );
    const fees = cleanTablesFor(demo.clientId).marketplaceFees;
    const before = await demo.database.db.$count(fees);
    const counts = await ingestAmazonSp(
      { db: demo.database.db, connect: large, now: () => new Date("2026-12-04T06:30:00Z") },
      { clientId: demo.clientId, ordersSince: ORDERS_SINCE, settlementsSince: ORDERS_SINCE },
    );
    const written = Number(counts["settlementFees"]);
    expect(written).toBeGreaterThanOrEqual(6_000);
    expect(await demo.database.db.$count(fees)).toBe(before + written);
  });
});

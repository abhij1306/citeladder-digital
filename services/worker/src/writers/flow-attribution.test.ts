import { DEMO_DATA_END } from "@citeladder/core";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, runInline, TEST_NOW, type DemoClient } from "../test-support.ts";
import { attributeFlowOrders, utmContentOf, type AttributionOrder, type FlowStepDayRow } from "./flow-attribution.ts";

const adminUrl = testDatabaseUrl();

const FLOWS = [
  { flowRef: "abandoned_checkout:carts", template: "abandoned_checkout", offerCode: "CART5" },
  { flowRef: "welcome_series:new", template: "welcome_series", offerCode: "WELCOME10" },
];

const step = (
  flowRef: string,
  stepRef: string,
  sent: { readonly date: string; readonly count: number },
): FlowStepDayRow => ({
  flowRef,
  stepRef,
  date: sent.date,
  entered: sent.count,
  completed: sent.count,
});

const DAYS: readonly FlowStepDayRow[] = [
  step("abandoned_checkout:carts", "Checkout started", { date: "2026-11-10", count: 40 }),
  step("abandoned_checkout:carts", "WhatsApp reminder", { date: "2026-11-12", count: 20 }),
  step("abandoned_checkout:carts", "Email offer", { date: "2026-11-10", count: 12 }),
  step("welcome_series:new", "Customer signed up", { date: "2026-11-12", count: 30 }),
  step("welcome_series:new", "Welcome email", { date: "2026-11-12", count: 28 }),
  step("welcome_series:new", "First order offer", { date: "2026-11-12", count: 0 }),
];

const order = (id: string, patch: Partial<AttributionOrder>): AttributionOrder => ({
  orderId: id,
  day: "2026-11-13",
  revenuePaise: 100_000,
  customerKey: null,
  utmCampaign: null,
  utmContent: null,
  codes: [],
  ...patch,
});

describe("flow attribution rule", () => {
  it("credits a used offer code over a UTM, to the send that carried the code, on the order day", () => {
    const credits = attributeFlowOrders({
      flows: FLOWS,
      days: DAYS,
      orders: [order("1", { codes: ["cart5"], utmCampaign: "welcome_series" })],
    });
    expect(credits).toEqual([
      {
        flowRef: "abandoned_checkout:carts",
        stepRef: "Email offer",
        date: "2026-11-13",
        orders: 1,
        revenuePaise: 100_000,
      },
    ]);
  });

  it("matches utm_campaign to the flow ref or template, case-insensitively, at the last send that went out", () => {
    const credits = attributeFlowOrders({
      flows: FLOWS,
      days: DAYS,
      orders: [order("1", { utmCampaign: "Welcome_Series" }), order("2", { utmCampaign: "WELCOME_SERIES:NEW" })],
    });
    expect(credits).toEqual([
      {
        flowRef: "welcome_series:new",
        stepRef: "Welcome email",
        date: "2026-11-13",
        orders: 2,
        revenuePaise: 200_000,
      },
    ]);
  });

  it("credits a UTM order to the send its utm_content names, and a used code to the offer send", () => {
    const sameDay = [
      step("abandoned_checkout:carts", "WhatsApp reminder", { date: "2026-11-12", count: 20 }),
      step("abandoned_checkout:carts", "Email offer", { date: "2026-11-12", count: 12 }),
    ];
    const credited = (patch: Partial<AttributionOrder>) =>
      attributeFlowOrders({ flows: FLOWS, days: sameDay, orders: [order("1", patch)] }).map((credit) => credit.stepRef);
    expect(credited({ utmCampaign: "abandoned_checkout" })).toEqual(["Email offer"]);
    expect(credited({ utmCampaign: "abandoned_checkout", utmContent: "whatsapp_reminder" })).toEqual([
      "WhatsApp reminder",
    ]);
    expect(credited({ utmCampaign: "abandoned_checkout", utmContent: "WhatsApp Reminder" })).toEqual([
      "WhatsApp reminder",
    ]);
    expect(credited({ utmCampaign: "abandoned_checkout", utmContent: "banner" })).toEqual(["Email offer"]);
    expect(credited({ codes: ["CART5"], utmContent: "whatsapp_reminder" })).toEqual(["Email offer"]);
  });

  it("reads utm_content from the landing link without its fragment", () => {
    expect(utmContentOf("/products/a?utm_campaign=x&utm_content=whatsapp_reminder#reviews")).toBe("whatsapp_reminder");
    expect(utmContentOf("/products/a#top")).toBeNull();
    expect(utmContentOf(null)).toBeNull();
  });

  it("counts only orders within 7 days after a day the flow sent, and none before it", () => {
    const credits = attributeFlowOrders({
      flows: FLOWS,
      days: DAYS,
      orders: [
        order("early", { utmCampaign: "welcome_series", day: "2026-11-11" }),
        order("edge", { utmCampaign: "welcome_series", day: "2026-11-19" }),
        order("late", { utmCampaign: "welcome_series", day: "2026-11-20" }),
      ],
    });
    expect(credits.map((credit) => [credit.date, credit.orders])).toEqual([["2026-11-19", 1]]);
  });

  it("counts one order per contact per send, and every order without a contact", () => {
    const credits = attributeFlowOrders({
      flows: FLOWS,
      days: DAYS,
      orders: [
        order("a1", { codes: ["CART5"], customerKey: "k1" }),
        order("a2", { codes: ["CART5"], customerKey: "k1", day: "2026-11-14" }),
        order("b1", { codes: ["CART5"], customerKey: "k2" }),
        order("n1", { codes: ["CART5"] }),
        order("n2", { codes: ["CART5"] }),
      ],
    });
    expect(credits.reduce((total, credit) => total + credit.orders, 0)).toBe(4);
  });

  it("credits a UTM order to the latest send day and never to a trigger step", () => {
    const credits = attributeFlowOrders({
      flows: FLOWS,
      days: DAYS,
      orders: [order("1", { utmCampaign: "abandoned_checkout" })],
    });
    expect(credits.map((credit) => credit.stepRef)).toEqual(["WhatsApp reminder"]);
  });

  it("credits any step that sent for a flow whose template it does not know", () => {
    const credits = attributeFlowOrders({
      flows: [{ flowRef: "custom:vip", template: null, offerCode: "VIP" }],
      days: [step("custom:vip", "Custom send", { date: "2026-11-12", count: 5 })],
      orders: [order("1", { codes: ["vip"] })],
    });
    expect(credits.map((credit) => credit.stepRef)).toEqual(["Custom send"]);
  });

  it("prefers the flow named by its ref over a later send of another flow on the same template", () => {
    const credits = attributeFlowOrders({
      flows: [...FLOWS, { flowRef: "welcome_series:vip", template: "welcome_series", offerCode: null }],
      days: [...DAYS, step("welcome_series:vip", "Welcome email", { date: "2026-11-13", count: 3 })],
      orders: [order("1", { utmCampaign: " welcome_series:new " }), order("2", { utmCampaign: "welcome_series" })],
    });
    expect(credits.map((credit) => [credit.flowRef, credit.orders])).toEqual([
      ["welcome_series:new", 1],
      ["welcome_series:vip", 1],
    ]);
  });

  it("ignores orders that name no flow", () => {
    expect(
      attributeFlowOrders({
        flows: FLOWS,
        days: DAYS,
        orders: [order("x", { utmCampaign: "winter_sale", codes: ["X"] })],
      }),
    ).toEqual([]);
  });
});

describe.skipIf(adminUrl === undefined)("attribute_flows writer", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await runInline(demo, { names: ["pull_engines", "ingest_shopify"] });
  });

  afterAll(() => demo.database.close());

  it("writes flow orders and revenue from counted orders, idempotently", async () => {
    const db = demo.database.db;
    const sql = db.$client;
    const schema = sql(`c_${demo.clientId}`);
    const deps = { ...demoDeps(demo), enqueue: () => Promise.resolve(), followUp: () => Promise.resolve() };
    const run = () =>
      runJob(deps, { name: "attribute_flows", id: "flows-test", payload: { clientId: demo.clientId }, retried: false });
    const first = await run();
    expect(first).toMatchObject({ flows: 2, from: "2026-11-04" });
    expect(await run()).toEqual(first);
    const [written] = await sql<{ orders: number; revenue: number }[]>`
      select coalesce(sum(orders), 0)::int as orders, coalesce(sum(revenue_paise), 0)::bigint::int as revenue
      from ${schema}.flow_steps_daily`;
    expect(written).toEqual({ orders: first["ordersMatched"], revenue: first["revenuePaise"] });
    const [ceiling] = await sql<{ orders: number }[]>`
      select count(*)::int as orders from ${schema}.orders
      where created_at >= ${TEST_NOW.toISOString()}::timestamptz - interval '31 days'
        and cancelled_at is null and financial_status not in ('refunded', 'voided')
        and (lower(utm_campaign) in ('welcome_series', 'abandoned_checkout')
          or exists (select 1 from unnest(discount_codes) used where lower(used) in ('cart5', 'welcome10')))`;
    expect(Number(first["ordersMatched"])).toBeLessThanOrEqual(ceiling?.orders ?? 0);
    expect(Number(first["ordersMatched"])).toBeGreaterThan(0);
  });

  it("credits the demo abandoned checkout WhatsApp orders to the reminder over the whole demo November", async () => {
    const sql = demo.database.db.$client;
    const schema = sql(`c_${demo.clientId}`);
    const deps = {
      ...demoDeps(demo),
      now: () => DEMO_DATA_END,
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    const counts = await runJob(deps, {
      name: "attribute_flows",
      id: "flows-demo-month",
      payload: { clientId: demo.clientId },
      retried: false,
    });
    expect(counts).toMatchObject({ from: "2026-11-01" });
    const rows = await sql<{ step: string; orders: number; revenue: number }[]>`
      select step_ref as step, sum(orders)::int as orders, sum(revenue_paise)::bigint::int as revenue
      from ${schema}.flow_steps_daily
      where flow_ref = 'abandoned_checkout:checkout_no_order_7d' and date between '2026-11-01' and '2026-11-30'
        and orders > 0
      group by step_ref`;
    expect(rows).toEqual([{ step: "WhatsApp reminder", orders: 31, revenue: 7_100_000 }]);
  });
});

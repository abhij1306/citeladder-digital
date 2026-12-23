import type { ContactRecord } from "@citeladder/adapters/twenty";
import { createLogger } from "@citeladder/core";
import { cleanTablesFor, clientObjects, contactKeyer, type CleanTables } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { NO_CRM_SOCIAL, pullCrmSocial } from "../crm-social.ts";
import { matchOrders } from "../match/job.ts";
import { createDemoClient, runInline, TEST_CONTACT_SECRET, TEST_NOW, type DemoClient } from "../test-support.ts";
import { refreshAds } from "./ads.ts";
import { refreshContacts, refreshOrders, refreshProducts, type RefreshScope } from "./shopify.ts";

const adminUrl = testDatabaseUrl();
const NEWER_VERSION_ID = "0000";
const recordSchema = z.object({ data: z.record(z.string(), z.unknown()) });

describe.skipIf(adminUrl === undefined)("warehouse refresh", () => {
  let demo: DemoClient;
  let tables: CleanTables;
  let scope: RefreshScope;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    tables = cleanTablesFor(demo.clientId);
    scope = {
      db: demo.database.db,
      clientId: demo.clientId,
      tables,
      contactKey: contactKeyer(TEST_CONTACT_SECRET, demo.clientId),
    };
    await runInline(demo, { names: ["pull_engines", "ingest_shopify", "ingest_ads"] });
  }, 240_000);

  afterAll(() => demo.database.close());

  const raw = (stream: string) =>
    sql`${sql.identifier(clientObjects(demo.clientId).rawSchema)}.${sql.identifier(stream)}`;

  async function refreshAll() {
    await refreshProducts(scope);
    await refreshOrders(scope);
    await refreshContacts(scope);
    await refreshAds(scope);
  }

  async function addNewerVersion(stream: string, patch: Readonly<Record<string, unknown>>) {
    const [row] = await demo.database.db.execute(sql`
      insert into ${raw(stream)} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select ${NEWER_VERSION_ID}, _airbyte_extracted_at + interval '1 microsecond', _airbyte_data || ${JSON.stringify(patch)}::jsonb
      from ${raw(stream)} order by _airbyte_data->>'segments.date' desc nulls last, _airbyte_raw_id desc limit 1
      returning _airbyte_data as data`);
    return recordSchema.parse(row).data;
  }

  async function storedVersions() {
    const names = [
      tables.orders,
      tables.orderLines,
      tables.contacts,
      tables.products,
      tables.campaigns,
      tables.adDaily,
      tables.creatives,
      tables.creativeDaily,
    ];
    return Promise.all(
      names.map(async (table) => {
        const [row] = await demo.database.db.execute(
          sql`select count(*)::int as rows, md5(string_agg(ctid::text || xmin::text, ',' order by ctid)) as versions from ${table}`,
        );
        return row;
      }),
    );
  }

  it("leaves every stored row untouched when the raw data did not change", async () => {
    await refreshAll();
    const before = await storedVersions();
    await refreshAll();
    expect(await storedVersions()).toEqual(before);
  }, 120_000);

  it("keeps the newest version of a record even when its raw id sorts first", async () => {
    const { db } = demo.database;
    const order = await addNewerVersion("shopify_raw__stream_orders", { financial_status: "refunded" });
    const customer = await addNewerVersion("shopify_raw__stream_customers", { default_address: { city: "Shillong" } });
    const item = await addNewerVersion("shopify_raw__stream_inventory_items", { cost: "4321.00" });
    const campaign = await addNewerVersion("facebook_marketing_raw__stream_campaigns", { name: "Renamed on Meta" });
    const metaDay = await addNewerVersion("facebook_marketing_raw__stream_ads_insights", { spend: 987.65 });
    const google = await addNewerVersion("google_ads_raw__stream_campaign", { "campaign.name": "Renamed on Google" });
    const googleDay = await addNewerVersion("google_ads_raw__stream_ad_group_ad", {
      "metrics.cost_micros": 123_450_000,
    });
    await refreshAll();

    const [storedOrder] = await db
      .select()
      .from(tables.orders)
      .where(eq(tables.orders.orderId, String(order["id"])));
    expect(storedOrder?.financialStatus).toBe("refunded");
    const contactKey = scope.contactKey(String(customer["email"] ?? customer["phone"]));
    const [contact] = await db.select().from(tables.contacts).where(eq(tables.contacts.contactKey, contactKey));
    expect(contact?.city).toBe("Shillong");
    const costs = await db.select({ cost: tables.products.costPaise }).from(tables.products);
    expect(item["id"]).toBeDefined();
    expect(costs.map((row) => row.cost)).toContain(432_100);
    const names = await db
      .select({ id: tables.campaigns.campaignId, name: tables.campaigns.name })
      .from(tables.campaigns);
    expect(names).toEqual(
      expect.arrayContaining([
        { id: String(campaign["id"]), name: "Renamed on Meta" },
        { id: String(google["campaign.id"]), name: "Renamed on Google" },
      ]),
    );
    const spendOn = async (adId: unknown, date: unknown) => {
      const [day] = await db
        .select({ spend: tables.adDaily.spendPaise })
        .from(tables.adDaily)
        .where(and(eq(tables.adDaily.adId, String(adId)), eq(tables.adDaily.date, String(date))));
      return day?.spend;
    };
    expect(await spendOn(metaDay["ad_id"], metaDay["date_start"])).toBe(98_765);
    expect(await spendOn(googleDay["ad_group_ad.ad.id"], googleDay["segments.date"])).toBe(12_345);
  }, 120_000);

  it("takes a campaign's UTM from the newest version of its ads", async () => {
    const { db } = demo.database;
    await db.execute(sql`
      insert into ${raw("facebook_marketing_raw__stream_ad_creatives")} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      values ('new-creative', now(), ${JSON.stringify({ id: "900001", name: "Swapped", url_tags: "utm_campaign=swapped_tag" })}::jsonb)`);
    const stream = raw("facebook_marketing_raw__stream_ads");
    const [ad] = await db.execute(sql`select _airbyte_data as data from ${stream} limit 1`);
    const campaignId = String(recordSchema.parse(ad).data["campaign_id"]);
    await db.execute(sql`
      insert into ${stream} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select '0' || _airbyte_raw_id, now(), _airbyte_data || '{"creative": {"id": "900001"}}'::jsonb
      from ${stream} where _airbyte_data->>'campaign_id' = ${campaignId}`);
    await refreshAds(scope);
    const [campaign] = await db.select().from(tables.campaigns).where(eq(tables.campaigns.campaignId, campaignId));
    expect(campaign?.utmCampaign).toBe("swapped_tag");
  });

  it("re-matches recent orders and older ones that lost their match, and nothing else", async () => {
    const { db } = demo.database;
    const window = { lookbackDays: 7, now: TEST_NOW };
    await matchOrders(db, tables, { ...window, all: true });
    const since = new Date(TEST_NOW.getTime() - 7 * 86_400_000).toISOString();
    const [recent] = await db.execute(
      sql`select count(*)::int as rows from ${tables.orders} where channel = 'shopify' and created_at >= ${since}`,
    );
    const recentRows = z.object({ rows: z.number() }).parse(recent).rows;
    expect((await matchOrders(db, tables, { ...window, all: false })).scanned).toBe(recentRows);

    await db.execute(sql`
      delete from ${tables.orderAttribution} where order_id in (
        select order_id from ${tables.orderAttribution} join ${tables.orders} using (order_id)
        where created_at < ${since} order by order_id limit 3)`);
    expect((await matchOrders(db, tables, { ...window, all: false })).scanned).toBe(recentRows + 3);
    expect((await matchOrders(db, tables, { ...window, all: false })).scanned).toBe(recentRows);
  });

  it("lets a Shopify refresh and a CRM pull write the same contacts at once", async () => {
    const { db } = demo.database;
    const emails = ["one@example.test", "two@example.test", "three@example.test"];
    const byKey = emails
      .map((email) => ({ email, contactKey: scope.contactKey(email) }))
      .toSorted((left, right) => left.contactKey.localeCompare(right.contactKey));
    const customers = raw("shopify_raw__stream_customers");
    await db.execute(sql`delete from ${customers}`);
    await db.execute(sql`
      insert into ${customers} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      values ${sql.join(
        byKey
          .toReversed()
          .map(({ email }, at) => sql`(${String(at)}, now(), ${JSON.stringify({ email, orders_count: 2 })}::jsonb)`),
        sql`, `,
      )}`);
    await db.insert(tables.contacts).values(byKey.map(({ contactKey }) => ({ contactKey })));
    const crm: ContactRecord[] = byKey.map(({ contactKey }) => ({
      kind: "contact",
      contactKey,
      emailOptIn: false,
      waOptIn: false,
      consentAt: null,
      consentSource: null,
      segments: ["vip"],
    }));
    const pull = async function* () {
      yield* crm;
    };

    const blocked = async (sessions: number): Promise<void> => {
      const [row] = await demo.database.db.$client<{ waiting: number }[]>`
        select count(*)::int as waiting from pg_stat_activity
        where datname = current_database() and wait_event_type = 'Lock'`;
      if ((row?.waiting ?? 0) >= sessions) return;
      await new Promise((resolve) => setTimeout(resolve, 20));
      await blocked(sessions);
    };
    const middle = byKey[1]?.contactKey ?? "";
    const writers = await db.transaction(async (tx) => {
      await tx.execute(sql`select 1 from ${tables.contacts} where contact_key = ${middle} for update`);
      const refresh = refreshContacts(scope);
      const crmPull = pullCrmSocial(db, tables, {
        source: { ...NO_CRM_SOCIAL, contacts: pull },
        since: TEST_NOW,
        logger: createLogger("refresh-test", () => undefined),
      });
      const settled = Promise.allSettled([refresh, crmPull]);
      await blocked(2);
      return { settled };
    });
    expect(await writers.settled).toEqual([
      { status: "fulfilled", value: { kind: "read", rows: 3 } },
      { status: "fulfilled", value: expect.objectContaining({ contacts: 3 }) },
    ]);
    const stored = await db
      .select({ orders: tables.contacts.ordersCount, segments: tables.contacts.segments })
      .from(tables.contacts)
      .where(eq(tables.contacts.contactKey, middle));
    expect(stored).toEqual([{ orders: 2, segments: ["vip"] }]);
  }, 30_000);
});

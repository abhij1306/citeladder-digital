import type { ContactRecord } from "@citeladder/adapters/twenty";
import { createLogger } from "@citeladder/core";
import { cleanTablesFor, clientObjects, contactKeyer, schema, type CleanTables } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { RAW_BATCH } from "@citeladder/ingest";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { NO_CRM_SOCIAL, pullCrmSocial } from "../crm-social.ts";
import { matchOrders } from "../match/job.ts";
import { createDemoClient, runInline, TEST_CONTACT_SECRET, TEST_NOW, type DemoClient } from "../test-support.ts";
import { refreshAds } from "./ads.ts";
import { FULL_READ_HOURS, refreshStreams } from "./raw-reads.ts";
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
      tables.creativeAds,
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

  it("keeps each ad's own words and format, and the creative it shows now", async () => {
    const { db } = demo.database;
    await refreshAds(scope);
    const [carousel] = await db.select().from(tables.creatives).where(eq(tables.creatives.creativeId, "120000004103"));
    expect(carousel).toMatchObject({
      format: "Carousel",
      title: "Six colours carousel",
      body: "AC blankets from ₹999. Free delivery across India.",
    });
    const [ad] = await db.select().from(tables.creativeAds).where(eq(tables.creativeAds.adId, "120000003101"));
    expect(ad).toEqual({ platform: "meta", adId: "120000003101", creativeId: "120000004101", changedOn: null });
  });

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
    const metaDay = await addNewerVersion("facebook_marketing_raw__stream_ads_insights", {
      spend: 987.65,
      actions: [
        { action_type: "onsite_conversion.lead_grouped", value: "2" },
        { action_type: "lead", value: "7" },
        { action_type: "purchase", value: "3" },
      ],
    });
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
    const [claimed] = await db
      .select({ leads: tables.adDaily.platformLeads, orders: tables.adDaily.platformOrders })
      .from(tables.adDaily)
      .where(
        and(eq(tables.adDaily.adId, String(metaDay["ad_id"])), eq(tables.adDaily.date, String(metaDay["date_start"]))),
      );
    expect(claimed).toEqual({ leads: 7, orders: 3 });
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

  const rowsRead = async () => {
    const products = await refreshProducts(scope);
    const orders = await refreshOrders(scope);
    const contacts = await refreshContacts(scope);
    const { meta, google } = await refreshAds(scope);
    return [products, orders, contacts, meta, google].map((read) => (read.kind === "read" ? read.rows : read.kind));
  };
  const storedStatus = async (orderId: unknown) => {
    const [order] = await demo.database.db
      .select({ status: tables.orders.financialStatus })
      .from(tables.orders)
      .where(eq(tables.orders.orderId, String(orderId)));
    return order?.status;
  };

  it("reads only appended rows, and nothing when no row was added", async () => {
    await refreshAll();
    expect(await rowsRead()).toEqual([0, 0, 0, 0, 0]);
    const orders = raw("shopify_raw__stream_orders");
    const [row] = await demo.database.db.execute(sql`
      insert into ${orders} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select 'appended', max(_airbyte_extracted_at) over () + interval '1 second', _airbyte_data || '{"financial_status": "voided"}'::jsonb
      from ${orders} limit 1 returning _airbyte_data as data`);
    expect(await rowsRead()).toEqual([0, 1, 0, 0, 0]);
    expect(await storedStatus(recordSchema.parse(row).data["id"])).toBe("voided");
  }, 120_000);

  it("reads the whole stream again when a row lands behind the last one read", async () => {
    await refreshAll();
    const orders = raw("shopify_raw__stream_orders");
    await demo.database.db.execute(sql`
      insert into ${orders} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select 'late', '2020-01-01T00:00:00Z', _airbyte_data || '{"id": "late-order"}'::jsonb from ${orders} limit 1`);
    const [read] = await demo.database.db.execute(sql`select count(*)::int as rows from ${orders}`);
    expect(await refreshOrders(scope)).toMatchObject(z.object({ rows: z.number() }).parse(read));
    expect(await storedStatus("late-order")).toBeDefined();
  }, 120_000);

  it("reads the same rows again after a refresh that failed in a later batch", async () => {
    await refreshAll();
    const orders = raw("shopify_raw__stream_orders");
    const added = RAW_BATCH + 1;
    const savedMark = () =>
      demo.database.db.select().from(schema.rawReads).where(eq(schema.rawReads.stream, "shopify_raw__stream_orders"));
    const before = await savedMark();
    await demo.database.db.execute(sql`
      insert into ${orders} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select 'failing-' || lpad(n::text, 5, '0'), now() + interval '1 day', row._airbyte_data
        || jsonb_build_object('id', 'retried-' || n, 'total_price', case when n = ${added}::int then 'x' else '10.00' end)
      from (select _airbyte_data from ${orders} limit 1) row, generate_series(1, ${added}::int) as n`);
    await expect(refreshOrders(scope)).rejects.toThrow();
    expect(await storedStatus("retried-1")).toBeDefined();
    expect(await savedMark()).toEqual(before);

    await demo.database.db.execute(
      sql`update ${orders} set _airbyte_data = _airbyte_data || '{"total_price": "10.00"}'::jsonb where _airbyte_data->>'total_price' = 'x'`,
    );
    expect(await refreshOrders(scope)).toMatchObject({ rows: added });
    expect(await storedStatus(`retried-${added}`)).toBeDefined();
  }, 120_000);

  it("reads every record again when a lookup row lands after the refresh was planned", async () => {
    const { db } = demo.database;
    await refreshAll();
    const append = (stream: string) =>
      db.execute(sql`
        insert into ${raw(stream)} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
        select 'planned', now() + interval '2 days', _airbyte_data from ${raw(stream)} limit 1`);
    await append("shopify_raw__stream_products");
    const [products] = await db.execute(sql`select count(*)::int as rows from ${raw("shopify_raw__stream_products")}`);
    const lookup = { source: "shopify", stream: "inventory_items" };
    const records = { source: "shopify", stream: "products" };
    const read = await refreshStreams(scope, { records, lookups: [lookup] }, async (reader) => {
      await append("shopify_raw__stream_inventory_items");
      await reader.whole(lookup, () => Promise.resolve());
      return reader.fresh(records, () => Promise.resolve());
    });
    expect(read).toMatchObject(z.object({ rows: z.number() }).parse(products));
  }, 120_000);

  it("applies a changed inventory cost or lost share to records that did not change", async () => {
    const { db } = demo.database;
    await refreshAll();
    const [product] = await db.execute(sql`
      select _airbyte_data as data from ${raw("shopify_raw__stream_products")}
      where _airbyte_data->'variants'->0->>'inventory_item_id' is not null limit 1`);
    const { id, variants } = z
      .object({ id: z.coerce.string(), variants: z.array(z.object({ inventory_item_id: z.coerce.string() })) })
      .parse(recordSchema.parse(product).data);
    await db.execute(sql`
      insert into ${raw("shopify_raw__stream_inventory_items")} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      values ('new-cost', now() + interval '3 days', ${JSON.stringify({ id: variants[0]?.inventory_item_id, cost: "77.00" })}::jsonb)`);
    const shares = raw("google_ads_raw__stream_campaign");
    const [share] = await db.execute(sql`
      insert into ${shares} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select 'new-share', now() + interval '1 day', _airbyte_data || '{"metrics.search_budget_lost_impression_share": 0.4321}'::jsonb
      from ${shares} order by _airbyte_data->>'segments.date' desc limit 1 returning _airbyte_data as data`);
    await refreshAll();

    const [stored] = await db
      .select({ cost: tables.products.costPaise })
      .from(tables.products)
      .where(eq(tables.products.productId, id));
    expect(stored?.cost).toBe(7_700);
    const day = recordSchema.parse(share).data;
    const lost = await db
      .selectDistinct({ share: tables.adDaily.impressionShareLostBudget })
      .from(tables.adDaily)
      .where(
        and(
          eq(tables.adDaily.campaignId, String(day["campaign.id"])),
          eq(tables.adDaily.date, String(day["segments.date"])),
        ),
      );
    expect(lost).toEqual([{ share: 0.4321 }]);
  }, 120_000);

  it("reads every stream from the start once a day", async () => {
    const { db } = demo.database;
    await refreshAll();
    const [order] = await db.select({ id: tables.orders.orderId }).from(tables.orders).limit(1);
    const id = order?.id ?? "";
    const status = await storedStatus(id);
    await db.update(tables.orders).set({ financialStatus: "drifted" }).where(eq(tables.orders.orderId, id));
    expect(await rowsRead()).toEqual([0, 0, 0, 0, 0]);
    expect(await storedStatus(id)).toBe("drifted");

    await db
      .update(schema.rawReads)
      .set({ readFromStartAt: sql`now() - make_interval(hours => ${FULL_READ_HOURS})` })
      .where(eq(schema.rawReads.clientId, demo.clientId));
    expect(Math.min(...(await rowsRead()).map(Number))).toBeGreaterThan(0);
    expect(await storedStatus(id)).toBe(status);
    expect(await rowsRead()).toEqual([0, 0, 0, 0, 0]);
  }, 120_000);

  it("takes a campaign's UTM from the newest version of its ads, and dates the swap", async () => {
    const { db } = demo.database;
    await refreshAds(scope);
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
    const swapped = sql`${tables.creativeAds.creativeId} = '900001'`;
    const links = await db
      .select({ today: sql<boolean>`${tables.creativeAds.changedOn} = current_date` })
      .from(tables.creativeAds)
      .where(swapped);
    expect(links.length).toBeGreaterThan(0);
    expect(links.every(({ today }) => today)).toBe(true);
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
      { status: "fulfilled", value: expect.objectContaining({ kind: "read", rows: 3 }) },
      { status: "fulfilled", value: expect.objectContaining({ contacts: 3 }) },
    ]);
    const stored = await db
      .select({ orders: tables.contacts.ordersCount, segments: tables.contacts.segments })
      .from(tables.contacts)
      .where(eq(tables.contacts.contactKey, middle));
    expect(stored).toEqual([{ orders: 2, segments: ["vip"] }]);
  }, 30_000);
});

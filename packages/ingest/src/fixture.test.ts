import { createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { airbyteStreams, demoData } from "@citeladder/mocks-server/airbyte";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createFixtureIngestor } from "./fixture.ts";
import type { Ingestor } from "./ingestor.ts";
import { countRaw, eachRawBatch, RAW_BATCH, RAW_START, rawChange, replaceRawStream, type RawMark } from "./raw.ts";

const adminUrl = testDatabaseUrl();
const EXPECTED_RAW_ROWS = {
  shopify_raw__stream_orders: 3_468,
  shopify_raw__stream_products: 9,
  shopify_raw__stream_customers: 18_420,
  shopify_raw__stream_inventory_items: 9,
  facebook_marketing_raw__stream_campaigns: 3,
  facebook_marketing_raw__stream_ads: 6,
  facebook_marketing_raw__stream_ad_creatives: 5,
  facebook_marketing_raw__stream_ads_insights: 5 * 395,
  google_ads_raw__stream_campaign: 3 * 395,
  google_ads_raw__stream_ad_group_ad: 4 * 395,
};

function streamOf(table: string) {
  const [source = "", stream = ""] = table.split("_raw__stream_");
  return { source, stream };
}

describe.skipIf(adminUrl === undefined)("fixture ingestor", () => {
  let database: TestDatabase;
  let demo: string;
  let other: string;
  let ingestor: Ingestor;

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    demo = `${database.prefix}_demo`;
    other = `${database.prefix}_other`;
    await createClient(database.db, { client: { slug: demo, name: "Demo Home Textiles" }, actor: "test" });
    await createClient(database.db, { client: { slug: other, name: "Other client" }, actor: "test" });
    ingestor = createFixtureIngestor(database.db, (clientId, source) =>
      clientId === demo ? airbyteStreams(demoData(), source) : null,
    );
  }, 120_000);

  afterAll(async () => {
    await database.close();
  });

  async function ingestBoth(clientId: string) {
    return [await ingestor.ingest({ clientId, target: "shopify" }), await ingestor.ingest({ clientId, target: "ads" })];
  }

  async function storedCounts(clientId: string) {
    const counts = await Promise.all(
      Object.keys(EXPECTED_RAW_ROWS).map(async (table) => {
        return [table, (await countRaw(database.db, clientId, streamOf(table))) ?? "missing"] as const;
      }),
    );
    return Object.fromEntries(counts);
  }

  it("ingest demo: raw row counts as expected, the same on every run", async () => {
    const first = await ingestBoth(demo);
    const again = await ingestBoth(demo);

    expect(again).toEqual(first);
    expect(first.flatMap((result) => (result.kind === "loaded" ? Object.entries(result.streams) : []))).toEqual(
      Object.entries(EXPECTED_RAW_ROWS),
    );
    expect(await storedCounts(demo)).toEqual(EXPECTED_RAW_ROWS);
  }, 120_000);

  it("writes Airbyte raw-table columns with the platform record in _airbyte_data", async () => {
    const [columns] = await database.db.execute(sql`
      select string_agg(column_name, ',' order by ordinal_position) as names
      from information_schema.columns
      where table_schema = ${`raw_${demo}`} and table_name = 'shopify_raw__stream_orders'
    `);
    expect(columns).toEqual({
      names:
        "_airbyte_raw_id,_airbyte_extracted_at,_airbyte_loaded_at,_airbyte_data,_airbyte_meta,_airbyte_generation_id",
    });

    const seen: unknown[] = [];
    const total = await eachRawBatch(
      database.db,
      { slug: demo, name: { source: "shopify", stream: "orders" }, from: RAW_START },
      (rows) => {
        seen.push(rows.length);
        return Promise.resolve();
      },
    );
    expect(total).toMatchObject({ kind: "read", rows: EXPECTED_RAW_ROWS.shopify_raw__stream_orders });
    expect(seen).toEqual([RAW_BATCH, RAW_BATCH, RAW_BATCH, 468]);

    const [insight] = await database.db.execute(sql`
      select _airbyte_data as data from ${sql.identifier(`raw_${demo}`)}.facebook_marketing_raw__stream_ads_insights limit 1
    `);
    expect(insight).toMatchObject({
      data: {
        ad_id: expect.any(String),
        date_start: expect.any(String),
        spend: expect.any(Number),
        actions: expect.any(Array),
      },
    });
  });

  it("reads rows oldest extraction first, to the microsecond, whatever their raw ids", async () => {
    const name = { source: "shopify", stream: "versions" };
    await replaceRawStream(database.db, { slug: other, name, extractedAt: new Date() }, []);
    const rows = RAW_BATCH * 2 + 1;
    await database.db.execute(sql`
      insert into ${sql.identifier(`raw_${other}`)}.shopify_raw__stream_versions (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data)
      select md5(n::text), '2026-12-01T00:00:00Z'::timestamptz + (n / 2) * interval '1 microsecond', to_jsonb(n / 2)
      from generate_series(1, ${rows}::int) as n`);
    const seen: number[] = [];
    const read = await eachRawBatch(database.db, { slug: other, name, from: RAW_START }, (batch) => {
      seen.push(...batch.map((row) => Number(row.data)));
      return Promise.resolve();
    });
    expect(read).toMatchObject({ kind: "read", rows, mark: { rows } });
    expect(seen).toEqual(Array.from({ length: rows }, (_, at) => Math.floor((at + 1) / 2)));
  });

  it("resumes after a mark and tells appended rows from late, removed and missing ones", async () => {
    const name = { source: "shopify", stream: "marks" };
    const stream = { slug: other, name };
    expect(await rawChange(database.db, stream, RAW_START)).toBe("missing");
    await replaceRawStream(database.db, { ...stream, extractedAt: new Date("2026-12-01T00:00:00Z") }, []);
    const table = sql`${sql.identifier(`raw_${other}`)}.shopify_raw__stream_marks`;
    const add = ({ id, at }: { readonly id: string; readonly at: string }) =>
      database.db.execute(
        sql`insert into ${table} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_data) values (${id}, ${at}, '{}')`,
      );
    const readAfter = async (from: RawMark) => {
      const ids: string[] = [];
      const read = await eachRawBatch(database.db, { ...stream, from }, (batch) => {
        ids.push(...batch.map((row) => row.id));
        return Promise.resolve();
      });
      return { ids, mark: read.kind === "read" ? read.mark : RAW_START };
    };

    expect(await rawChange(database.db, stream, RAW_START)).toBe("none");
    await add({ id: "b", at: "2026-12-01T00:00:00.000002Z" });
    const first = await readAfter(RAW_START);
    expect(await rawChange(database.db, stream, first.mark)).toBe("none");
    await add({ id: "c", at: "2026-12-01T00:00:00.000002Z" });
    expect(await rawChange(database.db, stream, first.mark)).toBe("appended");
    const second = await readAfter(first.mark);
    expect(second).toMatchObject({ ids: ["c"], mark: { id: "c", rows: 2 } });
    await add({ id: "a", at: "2026-12-01T00:00:00.000001Z" });
    expect(await rawChange(database.db, stream, second.mark)).toBe("rewritten");
    await database.db.execute(sql`delete from ${table} where _airbyte_raw_id <> 'c'`);
    expect(await rawChange(database.db, stream, second.mark)).toBe("rewritten");
  });

  it("keeps clients apart and skips clients without a fixture", async () => {
    await expect(ingestor.ingest({ clientId: other, target: "shopify" })).resolves.toEqual({
      kind: "skipped",
      reason: "no fixture for client",
    });
    expect(Object.values(await storedCounts(other))).toEqual(Object.values(EXPECTED_RAW_ROWS).map(() => "missing"));
  });
});

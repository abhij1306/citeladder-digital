import { createHash } from "node:crypto";
import { chunksOf, LIMITS } from "@citeladder/core";
import { clientObjects, type Database } from "@citeladder/db";
import { sql } from "drizzle-orm";
import { z } from "zod";

export const RAW_BATCH = 1_000;

export type RawStreamName = { readonly source: string; readonly stream: string };
export type RawRecord = { readonly key: string; readonly data: Readonly<Record<string, unknown>> };
export type RawRow = { readonly id: string; readonly data: unknown };
export type RawMark = { readonly at: string; readonly id: string; readonly rows: number };
export type RawRead =
  { readonly kind: "missing" } | { readonly kind: "read"; readonly rows: number; readonly mark: RawMark };
export type RawChange = "missing" | "none" | "appended" | "rewritten";

export const RAW_START: RawMark = { at: "-infinity", id: "", rows: 0 };

type Executor = Pick<Database, "execute">;

const STREAM_PART = /^[a-z0-9_]{1,40}$/;
const rawRowSchema = z.object({ id: z.string(), at: z.string(), data: z.unknown() });
const countSchema = z.object({ count: z.coerce.number().int() });
const changeSchema = z.object({ known: z.coerce.number().int(), total: z.coerce.number().int() });
const existsSchema = z.object({ present: z.boolean() });
const latestSchema = z.object({ latest: z.coerce.date().nullable() });

export function rawTableName(name: RawStreamName): string {
  const parts = [name.source, name.stream];
  if (!parts.every((part) => STREAM_PART.test(part))) throw new RangeError(`bad raw stream ${parts.join("/")}`);
  return `${name.source}_raw__stream_${name.stream}`;
}

function table(slug: string, name: RawStreamName) {
  return sql`${sql.identifier(clientObjects(slug).rawSchema)}.${sql.identifier(rawTableName(name))}`;
}

function rawId(name: RawStreamName, key: string): string {
  const hex = createHash("sha256")
    .update(`${rawTableName(name)}|${key}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function rawTableExists(db: Executor, slug: string, name: RawStreamName): Promise<boolean> {
  const qualified = `${clientObjects(slug).rawSchema}.${rawTableName(name)}`;
  const [row] = await db.execute(sql`select to_regclass(${qualified}) is not null as present`);
  return existsSchema.parse(row).present;
}

async function createRawTable(tx: Executor, slug: string, name: RawStreamName): Promise<void> {
  const lockKey = ["raw", slug, rawTableName(name)].join(":");
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
  await tx.execute(sql`
    create table if not exists ${table(slug, name)} (
      _airbyte_raw_id text primary key,
      _airbyte_extracted_at timestamptz not null,
      _airbyte_loaded_at timestamptz,
      _airbyte_data jsonb not null,
      _airbyte_meta jsonb not null default '{}'::jsonb,
      _airbyte_generation_id bigint
    )
  `);
  await tx.execute(sql`
    create index if not exists ${sql.identifier(`idx_extracted_at_${rawTableName(name)}`)}
    on ${table(slug, name)} (_airbyte_extracted_at, _airbyte_raw_id)
  `);
}

export async function replaceRawStream(
  tx: Executor,
  target: { readonly slug: string; readonly name: RawStreamName; readonly extractedAt: Date },
  records: readonly RawRecord[],
): Promise<number> {
  const { slug, name, extractedAt } = target;
  await createRawTable(tx, slug, name);
  await tx.execute(sql`delete from ${table(slug, name)}`);
  await chunksOf(records, RAW_BATCH).reduce<Promise<unknown>>(
    (previous, batch) =>
      previous.then(() =>
        tx.execute(sql`
          insert into ${table(slug, name)} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_loaded_at, _airbyte_data, _airbyte_generation_id)
          values ${sql.join(
            batch.map(
              (record) =>
                sql`(${rawId(name, record.key)}, ${extractedAt.toISOString()}::timestamptz, now(), ${JSON.stringify(record.data)}::jsonb, 0)`,
            ),
            sql`, `,
          )}
        `),
      ),
    Promise.resolve(),
  );
  return records.length;
}

export async function appendRawVersions(
  tx: Executor,
  target: { readonly slug: string; readonly name: RawStreamName; readonly extractedAt: Date },
  records: readonly RawRecord[],
): Promise<number> {
  const { slug, name, extractedAt } = target;
  await createRawTable(tx, slug, name);
  await tx.execute(sql`
    create index if not exists ${sql.identifier(`idx_key_${rawTableName(name)}`)}
    on ${table(slug, name)} ((_airbyte_meta ->> 'key'), _airbyte_extracted_at desc)
    where _airbyte_meta ? 'key'
  `);
  const at = extractedAt.toISOString();
  const indexable = records.filter((record) => Buffer.byteLength(record.key) <= LIMITS.externalIdBytes);
  const latest = [...new Map(indexable.map((record) => [record.key, record])).values()];
  return chunksOf(latest, RAW_BATCH).reduce<Promise<number>>(async (previous, batch) => {
    const added = await previous;
    const values = JSON.stringify(
      batch.map(({ key, data }) => ({ id: rawId(name, `${key}|${at}|${JSON.stringify(data)}`), key, data })),
    );
    const inserted = await tx.execute(sql`
      insert into ${table(slug, name)} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_loaded_at, _airbyte_data, _airbyte_meta, _airbyte_generation_id)
      select r.id, ${at}::timestamptz, now(), r.data, jsonb_build_object('key', r.key), 0
      from jsonb_to_recordset(${values}::jsonb) as r (id text, key text, data jsonb)
      left join lateral (
        select t._airbyte_data as data from ${table(slug, name)} t
        where t._airbyte_meta ? 'key' and t._airbyte_meta ->> 'key' = r.key
        order by t._airbyte_extracted_at desc
        limit 1
      ) last on true
      where last.data is distinct from r.data
      returning 1
    `);
    return added + inserted.length;
  }, Promise.resolve(0));
}

export async function countRaw(db: Executor, slug: string, name: RawStreamName): Promise<number | null> {
  if (!(await rawTableExists(db, slug, name))) return null;
  const [row] = await db.execute(sql`select count(*) as count from ${table(slug, name)}`);
  return countSchema.parse(row).count;
}

export async function latestExtraction(db: Executor, slug: string, name: RawStreamName): Promise<Date | null> {
  if (!(await rawTableExists(db, slug, name))) return null;
  const [row] = await db.execute(sql`select max(_airbyte_extracted_at) as latest from ${table(slug, name)}`);
  return latestSchema.parse(row).latest;
}

function upTo(mark: RawMark) {
  return sql`(_airbyte_extracted_at, _airbyte_raw_id) <= (${mark.at}::text::timestamptz, ${mark.id}::text)`;
}

export async function rawChange(
  db: Executor,
  input: { readonly slug: string; readonly name: RawStreamName },
  mark: RawMark,
): Promise<RawChange> {
  if (!(await rawTableExists(db, input.slug, input.name))) return "missing";
  const [row] = await db.execute(sql`
    select count(*) filter (where ${upTo(mark)}) as known, count(*) as total from ${table(input.slug, input.name)}
  `);
  const { known, total } = changeSchema.parse(row);
  if (known !== mark.rows) return "rewritten";
  return total === known ? "none" : "appended";
}

export async function eachRawBatch(
  db: Executor,
  input: { readonly slug: string; readonly name: RawStreamName; readonly from: RawMark },
  visit: (rows: readonly RawRow[]) => Promise<void>,
): Promise<RawRead> {
  if (!(await rawTableExists(db, input.slug, input.name))) return { kind: "missing" };
  const step = async (after: RawMark): Promise<RawMark> => {
    const rows = await db.execute(sql`
      select _airbyte_raw_id as id, _airbyte_extracted_at::text as at, _airbyte_data as data from ${table(input.slug, input.name)}
      where (_airbyte_extracted_at, _airbyte_raw_id) > (${after.at}::text::timestamptz, ${after.id}::text)
      order by _airbyte_extracted_at, _airbyte_raw_id
      limit ${RAW_BATCH}
    `);
    const parsed = rows.map((row) => rawRowSchema.parse(row));
    const last = parsed.at(-1);
    if (last === undefined) return after;
    await visit(parsed);
    const mark = { at: last.at, id: last.id, rows: after.rows + parsed.length };
    return parsed.length < RAW_BATCH ? mark : step(mark);
  };
  const mark = await step(input.from);
  return { kind: "read", rows: mark.rows - input.from.rows, mark };
}

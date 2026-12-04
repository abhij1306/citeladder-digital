import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { MEASUREMENT_QUERIES_DIR } from "@citeladder/agents";
import { cleanSchemaName, cleanTablesFor, type Database } from "@citeladder/db";
import { inArray, sql } from "drizzle-orm";
import { z } from "zod";

const QUERY_ID = /^[a-z][a-z0-9_]{0,63}$/;
const texts = new Map<string, Promise<string>>();

function queryText(queryId: string): Promise<string> {
  if (!QUERY_ID.test(queryId)) return Promise.reject(new Error(`measurement query id ${queryId} is not valid`));
  const cached = texts.get(queryId);
  if (cached !== undefined) return cached;
  const loaded = readFile(join(MEASUREMENT_QUERIES_DIR, `${queryId}.sql`), "utf8");
  texts.set(queryId, loaded);
  loaded.catch(() => texts.delete(queryId));
  return loaded;
}

const valueRowsSchema = z
  .array(z.object({ value: z.union([z.number(), z.string(), z.null()]) }))
  .length(1)
  .transform(([row]) => (row === undefined || row.value === null ? null : Number(row.value)))
  .refine((value) => value === null || Number.isFinite(value), "value must be a finite number");

export type MeasureQuery = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly queryId: string;
  readonly window: { readonly from: string; readonly to: string };
  readonly params: Readonly<Record<string, unknown>>;
};

export async function measureValue(db: Database, query: MeasureQuery): Promise<number | null> {
  const text = await queryText(query.queryId);
  const rows = await db.$client.begin("read only", async (tx) => {
    await tx`select set_config('search_path', ${cleanSchemaName(query.clientId)}, true), set_config('TimeZone', ${query.timeZone}, true)`;
    return tx.unsafe(text, [query.window.from, query.window.to, JSON.stringify(query.params)]);
  });
  return valueRowsSchema.parse([...rows]);
}

export type CampaignState = { readonly dailyBudgetPaise: number | null; readonly status: string };

export async function campaignStates(
  db: Database,
  input: { readonly clientId: string; readonly refs: readonly string[] },
): Promise<ReadonlyMap<string, CampaignState>> {
  if (input.refs.length === 0) return new Map();
  const { campaigns } = cleanTablesFor(input.clientId);
  const ref = sql<string>`${campaigns.platform} || ':' || ${campaigns.campaignId}`;
  const rows = await db
    .select({ ref, dailyBudgetPaise: campaigns.dailyBudgetPaise, status: campaigns.status })
    .from(campaigns)
    .where(inArray(ref, [...input.refs]));
  return new Map(rows.map((row) => [row.ref, { dailyBudgetPaise: row.dailyBudgetPaise, status: row.status }]));
}

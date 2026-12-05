import { AD_PLATFORMS, addDays, localDate, localDateSchema } from "@citeladder/core";
import { cleanSchemaName, type Database } from "@citeladder/db";
import { latestExtraction } from "@citeladder/ingest";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { AD_DAY_STREAMS } from "../refresh/ads.ts";

export type PlatformLoad = { readonly lastDay: string; readonly extractedAt: Date | null };

function earliest(days: readonly string[]): string | undefined {
  return days.toSorted((left, right) => left.localeCompare(right))[0];
}

export function asOfFrom(
  loads: readonly PlatformLoad[],
  at: { readonly now: Date; readonly timeZone: string },
): string {
  const today = localDate(at.now, at.timeZone);
  const complete = loads.map((load) =>
    load.extractedAt === null
      ? load.lastDay
      : (earliest([load.lastDay, addDays(localDate(load.extractedAt, at.timeZone), -1)]) ?? load.lastDay),
  );
  const lastComplete = earliest(complete);
  if (lastComplete === undefined) return today;
  return earliest([addDays(lastComplete, 1), today]) ?? today;
}

const lastDaySchema = z.object({ last: localDateSchema.nullable() });
const presentSchema = z.object({ present: z.boolean() });

export async function hasAdData(db: Database, clientId: string): Promise<boolean> {
  const [row] = await db.execute(
    sql`select exists (select 1 from ${sql.identifier(cleanSchemaName(clientId))}.ad_daily where platform in ('meta', 'google')) as present`,
  );
  return presentSchema.parse(row).present;
}

async function platformLoad(
  db: Database,
  input: { readonly clientId: string; readonly platform: (typeof AD_PLATFORMS)[number] },
): Promise<PlatformLoad | null> {
  const [row] = await db.execute(
    sql`select max(date)::text as last from ${sql.identifier(cleanSchemaName(input.clientId))}.ad_daily where platform = ${input.platform}`,
  );
  const lastDay = lastDaySchema.parse(row).last;
  if (lastDay === null) return null;
  return { lastDay, extractedAt: await latestExtraction(db, input.clientId, AD_DAY_STREAMS[input.platform]) };
}

export async function dataAsOf(
  db: Database,
  input: { readonly clientId: string; readonly timeZone: string; readonly now: Date },
): Promise<string> {
  const loads = await Promise.all(
    AD_PLATFORMS.map((platform) => platformLoad(db, { clientId: input.clientId, platform })),
  );
  return asOfFrom(
    loads.filter((load) => load !== null),
    input,
  );
}

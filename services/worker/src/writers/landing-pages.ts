import { landingPageEvents, type Ga4Access, type Ga4Target } from "@citeladder/adapters/ga4";
import { addDays, inBatches, LIMITS, localDate } from "@citeladder/core";
import { cleanTablesFor, type Database } from "@citeladder/db";
import { and, gte, lte, sql } from "drizzle-orm";
import { clientTimeZone } from "../clients.ts";
import type { Configured } from "../configured.ts";

export type Ga4Connect = (clientId: string) => Configured<Ga4Access>;

export type LandingPageCounts = Readonly<Record<string, number | string>>;

async function firstPull(db: Database, clientId: string): Promise<boolean> {
  const table = cleanTablesFor(clientId).landingPageEventsDaily;
  const rows = await db.select({ date: table.date }).from(table).limit(1);
  return rows.length === 0;
}

async function store(
  db: Database,
  input: { readonly clientId: string; readonly from: string; readonly to: string; readonly target: Ga4Target },
): Promise<LandingPageCounts> {
  const read = await landingPageEvents(input.target, { start_date: input.from, end_date: input.to });
  const table = cleanTablesFor(input.clientId).landingPageEventsDaily;
  const lock = `landing_pages:${input.clientId}`;
  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lock}))`);
    await tx.delete(table).where(and(gte(table.date, input.from), lte(table.date, input.to)));
    await inBatches(read.rows, (rows) => tx.insert(table).values(rows).returning({ date: table.date }));
  });
  return {
    from: input.from,
    to: input.to,
    rows: read.rows.length,
    smallPagesGrouped: String(read.truncated),
    propertyTimeZone: read.timeZone ?? "unknown",
  };
}

export async function pullLandingPages(
  deps: { readonly db: Database; readonly ga4: Ga4Connect; readonly now: () => Date },
  clientId: string,
): Promise<LandingPageCounts> {
  const access = deps.ga4(clientId);
  if (access.kind === "invalid") throw new Error(access.reason);
  if (access.kind === "not_configured") return { skipped: "GA4 is not configured in this process" };
  if (access.value.kind === "not_connected") {
    return { skipped: `GA4 is not connected: set ${access.value.missing.join(", ")}` };
  }
  const to = addDays(localDate(deps.now(), await clientTimeZone(deps.db, clientId)), -1);
  const days = (await firstPull(deps.db, clientId)) ? LIMITS.ga4BackfillDays : LIMITS.ga4LookbackDays;
  return store(deps.db, { clientId, from: addDays(to, 1 - days), to, target: access.value.target });
}

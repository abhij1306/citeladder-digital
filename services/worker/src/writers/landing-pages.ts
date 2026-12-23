import {
  landingDayTotals,
  landingPageEvents,
  type Ga4Access,
  type Ga4Target,
  type LandingRows,
} from "@citeladder/adapters/ga4";
import { addDays, daysInSpan, inBatches, LIMITS, localDate, localDateSchema, type DateSpan } from "@citeladder/core";
import { cleanTablesFor, schema, type Database } from "@citeladder/db";
import { and, eq, gte, lte, sql } from "drizzle-orm";
import { clientTimeZone } from "../clients.ts";
import type { Configured } from "../configured.ts";

export type Ga4Connect = (clientId: string) => Configured<Ga4Access>;

export type LandingPageCounts = Readonly<Record<string, number | string>>;

type Pull = { readonly db: Database; readonly clientId: string; readonly target: Ga4Target };
type Stored = { readonly rows: number; readonly daysWithoutPages: number; readonly timeZone: string | null };

async function firstDayToRead(db: Database, clientId: string, to: string): Promise<string> {
  const table = cleanTablesFor(clientId).landingPageEventsDaily;
  const [row] = await db.select({ last: sql<string | null>`max(${table.date})::text` }).from(table);
  const backfill = addDays(to, 1 - LIMITS.ga4BackfillDays);
  const last = localDateSchema.nullable().parse(row?.last ?? null);
  if (last === null) return backfill;
  const newest = last < to ? last : to;
  const overlap = addDays(newest, 1 - LIMITS.ga4LookbackDays);
  return overlap > backfill ? overlap : backfill;
}

async function refuseOtherProperty(db: Database, clientId: string, propertyId: string): Promise<void> {
  const saved = await db
    .select({ ref: schema.connections.externalRef })
    .from(schema.connections)
    .where(and(eq(schema.connections.clientId, clientId), eq(schema.connections.kind, "ga4")));
  const others = saved.map((row) => row.ref.replace(/^properties\//, "")).filter((ref) => ref !== propertyId);
  if (others.length === 0) return;
  throw new Error(
    `The GA4 connection names property ${others.join(", ")} but the worker is set to ${propertyId}. Make them match, then the pull starts again.`,
  );
}

async function replaceDays(pull: Pull, span: DateSpan, read: LandingRows): Promise<void> {
  const table = cleanTablesFor(pull.clientId).landingPageEventsDaily;
  const lock = `landing_pages:${pull.clientId}`;
  await pull.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lock}))`);
    await tx.delete(table).where(and(gte(table.date, span.from), lte(table.date, span.to)));
    await inBatches(read.rows, (rows) => tx.insert(table).values(rows).returning({ date: table.date }));
  });
}

async function storeDayTotals(pull: Pull, date: string): Promise<Stored> {
  const totals = await landingDayTotals(pull.target, date);
  if (totals.kind === "too_large") throw new Error(`GA4 returned too many rows for the totals of ${date}`);
  await replaceDays(pull, { from: date, to: date }, totals);
  return { rows: totals.rows.length, daysWithoutPages: 1, timeZone: totals.timeZone };
}

async function store(pull: Pull, span: DateSpan): Promise<Stored> {
  const read = await landingPageEvents(pull.target, { start_date: span.from, end_date: span.to });
  if (read.kind === "rows") {
    await replaceDays(pull, span, read);
    return { rows: read.rows.length, daysWithoutPages: 0, timeZone: read.timeZone };
  }
  const days = daysInSpan(span);
  if (days === 1) return storeDayTotals(pull, span.from);
  const middle = addDays(span.from, Math.floor(days / 2) - 1);
  const earlier = await store(pull, { from: span.from, to: middle });
  const later = await store(pull, { from: addDays(middle, 1), to: span.to });
  return {
    rows: earlier.rows + later.rows,
    daysWithoutPages: earlier.daysWithoutPages + later.daysWithoutPages,
    timeZone: later.timeZone,
  };
}

export async function pullLandingPages(
  deps: { readonly db: Database; readonly ga4: Ga4Connect; readonly now: () => Date },
  clientId: string,
): Promise<LandingPageCounts> {
  const { db } = deps;
  const access = deps.ga4(clientId);
  if (access.kind === "invalid") throw new Error(access.reason);
  if (access.kind === "not_configured") return { skipped: "GA4 is not configured in this process" };
  if (access.value.kind === "not_connected") {
    return { skipped: `GA4 is not connected: set ${access.value.missing.join(", ")}` };
  }
  const { target } = access.value;
  await refuseOtherProperty(db, clientId, target.propertyId);
  const to = addDays(localDate(deps.now(), await clientTimeZone(db, clientId)), -1);
  const from = await firstDayToRead(db, clientId, to);
  const stored = await store({ db, clientId, target }, { from, to });
  return {
    from,
    to,
    rows: stored.rows,
    daysWithoutPages: stored.daysWithoutPages,
    propertyTimeZone: stored.timeZone ?? "unknown",
  };
}

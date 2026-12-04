import { CHANNELS, LIMITS, localDateSchema } from "@citeladder/core";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject, latestSummary, type CheckSummary } from "./insights.ts";
import { storedThresholds } from "./products.ts";
import { actions, agentRuns, checks } from "./schema.ts";

const int = z.coerce.number().int();
const counts = z.array(int);

const healthSchema = z
  .object({
    platform: z.string(),
    creative_id: z.string(),
    name: z.string(),
    format: z.string(),
    channel: z.enum(CHANNELS),
    spend_paise: int,
    weekly_impressions: counts,
    weekly_clicks: counts,
  })
  .transform((row) => ({
    ref: `${row.platform}:${row.creative_id}`,
    platform: row.platform,
    name: row.name,
    format: row.format,
    channel: row.channel,
    spendPaise: row.spend_paise,
    weeklyImpressions: row.weekly_impressions,
    weeklyClicks: row.weekly_clicks,
  }));
export type CreativeHealth = z.output<typeof healthSchema>;

const windowSchema = z.object({ has_creatives: z.boolean(), window_end: localDateSchema.nullable() });
const creativeActionSchema = z.object({
  id: z.string(),
  title: z.string(),
  type: z.string(),
  creative: z.string().nullable(),
});

export type CreativeAction = z.infer<typeof creativeActionSchema>;

export type CreativesData = {
  readonly hasCreatives: boolean;
  readonly windowEnd: string | null;
  readonly rows: readonly CreativeHealth[];
  readonly dropPct: number;
  readonly actions: readonly CreativeAction[];
  readonly summary: CheckSummary | null;
};

async function healthRows(db: Database, scope: { readonly clientId: string; readonly windowEnd: string }) {
  const fn = cleanObject(scope.clientId, "v_creative_health");
  const rows = await db.execute(
    sql`select * from ${fn}(${scope.windowEnd}::date, ${LIMITS.creativeWeeks}) limit ${LIMITS.creativeCards}`,
  );
  return rows.map((row) => healthSchema.parse(row));
}

export async function creativesData(db: Database, clientId: string): Promise<CreativesData> {
  const creatives = cleanObject(clientId, "creatives");
  const daily = cleanObject(clientId, "creative_daily");
  const [windowRows, thresholds, raised, summary] = await Promise.all([
    db.execute(sql`
      select exists (select 1 from ${creatives}) as has_creatives, (select max(date) + 1 from ${daily})::text as window_end`),
    storedThresholds(db, { clientId, checkKey: "creative_fatigue" }),
    db.execute(sql`
      select id, title, proposal->>'type' as type,
        coalesce(proposal->>'creative_id', evidence #>> '{0,snapshot,0,creative}') as creative
      from ${actions}
      where client_id = ${clientId} and check_key = 'creative_fatigue' and status = 'to_review'
      order by created_at desc`),
    latestSummary(db, { clientId, checkKey: "creative_fatigue" }),
  ]);
  const window = windowSchema.parse(windowRows[0]);
  const rows = window.window_end === null ? [] : await healthRows(db, { clientId, windowEnd: window.window_end });
  return {
    hasCreatives: window.has_creatives,
    windowEnd: window.window_end,
    rows,
    dropPct: thresholds["ctr_drop_pct"] ?? 0,
    actions: raised.map((row) => creativeActionSchema.parse(row)),
    summary,
  };
}

export type BriefState =
  | { readonly kind: "open"; readonly actionId: string }
  | { readonly kind: "disabled" }
  | { readonly kind: "running" }
  | { readonly kind: "ready" };

async function openCreativeBrief(db: Database, clientId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: actions.id })
    .from(actions)
    .where(
      and(
        eq(actions.clientId, clientId),
        eq(actions.status, "to_review"),
        sql`${actions.proposal}->>'type' = 'creative_brief'`,
      ),
    )
    .orderBy(desc(actions.createdAt))
    .limit(1);
  return row?.id ?? null;
}

async function fatigueCheck(db: Database, clientId: string): Promise<{ enabled: boolean; running: boolean }> {
  const [row] = await db
    .select({
      enabled: checks.enabled,
      running: sql<boolean>`exists (select 1 from ${agentRuns} where ${agentRuns.clientId} = ${clientId} and ${agentRuns.checkKey} = 'creative_fatigue' and ${agentRuns.status} = 'running')`,
    })
    .from(checks)
    .where(and(eq(checks.clientId, clientId), eq(checks.checkKey, "creative_fatigue")));
  return { enabled: row?.enabled === true, running: row?.running === true };
}

export async function creativeBriefState(db: Database, clientId: string): Promise<BriefState> {
  const [open, check] = await Promise.all([openCreativeBrief(db, clientId), fatigueCheck(db, clientId)]);
  if (open !== null) return { kind: "open", actionId: open };
  if (!check.enabled) return { kind: "disabled" };
  return check.running ? { kind: "running" } : { kind: "ready" };
}

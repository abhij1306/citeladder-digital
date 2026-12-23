import {
  evidenceSchema,
  OPEN_ACTION_STATUSES,
  measurementSchema,
  proposalSchema,
  type ActionStatus,
  type CheckKey,
  type Confidence,
  type ImpactKind,
  type Priority,
} from "@citeladder/core";
import { and, count, desc, eq, gte, inArray, max, notInArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { cleanTablesFor } from "./clean.ts";
import type { Database } from "./connection.ts";
import { PAGE_FIX_PREFIX } from "./page-fixes.ts";
import { actionEvents, actions, agentRuns, checks, users } from "./schema.ts";

export const MONEY_QUERIES: readonly string[] = ["channel_revenue", "matched_rev_by_campaign", "product_margin"];
const OPEN_ROWS = 2_000;
const CLOSED_ROWS = 500;
const DECISION_DAYS = 30;

export type ActionListRow = {
  readonly id: string;
  readonly title: string;
  readonly checkKey: CheckKey;
  readonly skillTitle: string | null;
  readonly fromAdDraft: boolean;
  readonly fromPageCheck: boolean;
  readonly priority: Priority;
  readonly status: ActionStatus;
  readonly impactPaise: number | null;
  readonly impactKind: ImpactKind;
  readonly finding: string;
};

export const skillTitleColumn = sql<string | null>`(${sql.raw(
  `select s.title from core.skill_runs r join core.skills s on s.skill_key = r.skill_key where r.client_id = "actions"."client_id" and r.id = "actions"."skill_run_id"`,
)})`;

export const fromAdDraftColumn = sql<boolean>`coalesce((${actions.proposal} ->> 'type') = 'launch_ads', false)`;
export const fromPageCheckColumn = sql<boolean>`starts_with(${actions.fingerprint}, ${PAGE_FIX_PREFIX})`;

export type ActionBoard = {
  readonly rows: readonly ActionListRow[];
  readonly counts: Readonly<Partial<Record<ActionStatus, number>>>;
  readonly decided: { readonly approved: number; readonly declined: number };
  readonly verified: { readonly count: number; readonly gainPaise: number };
  readonly lastRunAt: Date | null;
  readonly checks: number;
};

const measuredSchema = z.object({ outcome: z.string(), query_id: z.string(), change: z.number().nullable() });

export async function actionBoard(db: Database, input: { clientId: string; now: Date }): Promise<ActionBoard> {
  const since = new Date(input.now.getTime() - DECISION_DAYS * 86_400_000);
  const recent = and(eq(actionEvents.clientId, input.clientId), gte(actionEvents.at, since));
  const rowsWhere = (where: SQL | undefined, limit: number) =>
    db
      .select({
        id: actions.id,
        title: actions.title,
        checkKey: actions.checkKey,
        skillTitle: skillTitleColumn,
        fromAdDraft: fromAdDraftColumn,
        fromPageCheck: fromPageCheckColumn,
        priority: actions.priority,
        status: actions.status,
        impactPaise: actions.estImpactPaiseMonth,
        impactKind: actions.impactKind,
        finding: actions.finding,
      })
      .from(actions)
      .where(and(eq(actions.clientId, input.clientId), where))
      .orderBy(sql`${actions.estImpactPaiseMonth} desc nulls last`, desc(actions.updatedAt))
      .limit(limit);
  const [open, closed, statuses, decisions, measured, runs, enabled] = await Promise.all([
    rowsWhere(inArray(actions.status, [...OPEN_ACTION_STATUSES]), OPEN_ROWS),
    rowsWhere(notInArray(actions.status, [...OPEN_ACTION_STATUSES]), CLOSED_ROWS),
    db
      .select({ status: actions.status, total: count() })
      .from(actions)
      .where(eq(actions.clientId, input.clientId))
      .groupBy(actions.status),
    db
      .select({ type: actionEvents.type, total: count() })
      .from(actionEvents)
      .where(and(recent, inArray(actionEvents.type, ["approved", "declined"])))
      .groupBy(actionEvents.type),
    db
      .select({ payload: actionEvents.payload })
      .from(actionEvents)
      .where(and(recent, eq(actionEvents.type, "measured"))),
    db
      .select({ at: max(agentRuns.finishedAt) })
      .from(agentRuns)
      .where(eq(agentRuns.clientId, input.clientId)),
    db
      .select({ total: count() })
      .from(checks)
      .where(and(eq(checks.clientId, input.clientId), eq(checks.enabled, true))),
  ]);
  const decided = (type: "approved" | "declined") => decisions.find((row) => row.type === type)?.total ?? 0;
  const gains = measured
    .map((row) => measuredSchema.safeParse(row.payload))
    .flatMap((parsed) => (parsed.success && parsed.data.outcome === "improved" ? [parsed.data] : []))
    .filter((row) => MONEY_QUERIES.includes(row.query_id) && row.change !== null);
  return {
    rows: [...open, ...closed],
    counts: Object.fromEntries(statuses.map((row) => [row.status, row.total])),
    decided: { approved: decided("approved"), declined: decided("declined") },
    verified: { count: gains.length, gainPaise: gains.reduce((sum, row) => sum + Math.round(row.change ?? 0), 0) },
    lastRunAt: runs[0]?.at ?? null,
    checks: enabled[0]?.total ?? 0,
  };
}

const detailSchema = z.object({
  evidence: z.array(evidenceSchema),
  reasoning: z.array(z.string()),
  proposal: proposalSchema,
  measurement: measurementSchema,
});

export type ActionTimelineEvent = {
  readonly id: string;
  readonly type: (typeof actionEvents.$inferSelect)["type"];
  readonly actorName: string | null;
  readonly payload: unknown;
  readonly at: Date;
};

export type CampaignInfo = { readonly name: string; readonly dailyBudgetPaise: number | null };

export type ActionDetail = z.output<typeof detailSchema> & {
  readonly id: string;
  readonly checkKey: CheckKey;
  readonly skillTitle: string | null;
  readonly fromAdDraft: boolean;
  readonly fromPageCheck: boolean;
  readonly title: string;
  readonly priority: Priority;
  readonly status: ActionStatus;
  readonly impactPaise: number | null;
  readonly impactKind: ImpactKind;
  readonly confidence: Confidence;
  readonly finding: string;
  readonly createdAt: Date;
  readonly events: readonly ActionTimelineEvent[];
  readonly campaigns: ReadonlyMap<string, CampaignInfo>;
};

function campaignRefs(proposal: z.output<typeof proposalSchema>): string[] {
  switch (proposal.type) {
    case "budget_shift":
      return [proposal.from, proposal.to];
    case "pause_ads":
    case "resume_ads":
      return [...proposal.targets];
    case "bid_change":
      return [proposal.target];
    case "add_negative":
      return [proposal.campaign];
    case "launch_ads":
      return [...new Set(proposal.ad_sets.map((adSet) => adSet.campaign))];
    default:
      return [];
  }
}

async function campaignInfo(db: Database, input: { clientId: string; refs: readonly string[] }) {
  if (input.refs.length === 0) return new Map<string, CampaignInfo>();
  const { campaigns } = cleanTablesFor(input.clientId);
  const ref = sql<string>`${campaigns.platform} || ':' || ${campaigns.campaignId}`;
  const rows = await db
    .select({ ref, name: campaigns.name, dailyBudgetPaise: campaigns.dailyBudgetPaise })
    .from(campaigns)
    .where(inArray(ref, [...input.refs]));
  return new Map(rows.map((row) => [row.ref, { name: row.name, dailyBudgetPaise: row.dailyBudgetPaise }]));
}

export async function actionDetail(
  db: Database,
  input: { clientId: string; actionId: string },
): Promise<ActionDetail | null> {
  const [found] = await db
    .select({ row: actions, skillTitle: skillTitleColumn })
    .from(actions)
    .where(and(eq(actions.clientId, input.clientId), eq(actions.id, input.actionId)));
  if (found === undefined) return null;
  const { row, skillTitle } = found;
  const result = detailSchema.safeParse(row);
  if (!result.success) return null;
  const parsed = result.data;
  const [events, campaigns] = await Promise.all([
    db
      .select({
        id: actionEvents.id,
        type: actionEvents.type,
        actorName: users.name,
        payload: actionEvents.payload,
        at: actionEvents.at,
      })
      .from(actionEvents)
      .leftJoin(users, sql`${users.id}::text = ${actionEvents.actor}`)
      .where(and(eq(actionEvents.clientId, input.clientId), eq(actionEvents.actionId, input.actionId)))
      .orderBy(desc(actionEvents.at)),
    campaignInfo(db, { clientId: input.clientId, refs: campaignRefs(parsed.proposal) }),
  ]);
  return {
    ...parsed,
    id: row.id,
    checkKey: row.checkKey,
    skillTitle,
    fromAdDraft: parsed.proposal.type === "launch_ads",
    fromPageCheck: row.fingerprint.startsWith(PAGE_FIX_PREFIX),
    title: row.title,
    priority: row.priority,
    status: row.status,
    impactPaise: row.estImpactPaiseMonth,
    impactKind: row.impactKind,
    confidence: row.confidence,
    finding: row.finding,
    createdAt: row.createdAt,
    events,
    campaigns,
  };
}

export async function actionClient(db: Database, actionId: string): Promise<string | null> {
  const [row] = await db.select({ clientId: actions.clientId }).from(actions).where(eq(actions.id, actionId));
  return row?.clientId ?? null;
}

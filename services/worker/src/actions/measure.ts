import {
  actionSchema,
  addDays,
  compareRates,
  LANDING_CONVERSION_QUERY,
  LANDING_CONVERSIONS_QUERY,
  LANDING_VISITS_QUERY,
  LIMITS,
  localDate,
  localDateSchema,
  zonedMidnight,
  type ActionInput,
  SIGNIFICANCE,
  TOO_FEW_VISITS,
  type Measurement,
  type Proposal,
  type RateSample,
} from "@citeladder/core";
import { cleanTablesFor, schema } from "@citeladder/db";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { clientTimeZone } from "../clients.ts";
import type { ActionDeps, Counts } from "./execute.ts";
import { latestEvents, loadAction, transition, type ActionRef, type StoredAction } from "./store.ts";
import { measureValue, type MeasureQuery } from "./warehouse.ts";

const LOWER_IS_BETTER: ReadonlySet<string> = new Set([
  "campaign_cpa",
  "campaign_spend",
  "open_feed_issues",
  "search_term_waste",
  "campaign_acos",
  "campaign_cost_per_lead",
  "lead_claim_ratio",
]);

export type Judgement = {
  readonly status: "verified" | "no_effect";
  readonly outcome: "improved" | "no_effect" | "not_measured";
  readonly change: number | null;
  readonly changePct: number | null;
  readonly cause?: typeof TOO_FEW_VISITS;
};

export function judge(input: {
  readonly queryId: string;
  readonly before: number | null;
  readonly after: number | null;
}): Judgement {
  const { before, after } = input;
  if (before === null || after === null) {
    return { status: "no_effect", outcome: "not_measured", change: null, changePct: null };
  }
  const change = after - before;
  const changePct = before === 0 ? null : (change / Math.abs(before)) * 100;
  const better = LOWER_IS_BETTER.has(input.queryId) ? change < 0 : change > 0;
  const large = changePct === null || Math.abs(changePct) >= LIMITS.measureMinChangePct;
  return better && large
    ? { status: "verified", outcome: "improved", change, changePct }
    : { status: "no_effect", outcome: "no_effect", change, changePct };
}

const DAY_MS = 86_400_000;
const NOT_MEASURED: Judgement = { status: "no_effect", outcome: "not_measured", change: null, changePct: null };

type Samples = { readonly before: RateSample | null; readonly after: RateSample | null };

export function judgeRates({ before, after }: Samples): Judgement {
  if (before === null || after === null) return NOT_MEASURED;
  const compared = compareRates(before, after);
  if (compared === null) return { ...NOT_MEASURED, cause: TOO_FEW_VISITS };
  const change = compared.difference * 100;
  const changePct = compared.baseRate === 0 ? null : (compared.difference / compared.baseRate) * 100;
  return compared.pValue < SIGNIFICANCE && change > 0
    ? { status: "verified", outcome: "improved", change, changePct }
    : { status: "no_effect", outcome: "no_effect", change, changePct };
}

type Reading = Omit<MeasureQuery, "window">;

async function landingSample(deps: ActionDeps, query: Reading, window: MeasureQuery["window"]) {
  const read = (queryId: string) => measureValue(deps.db, { ...query, queryId, window });
  const [sessions, conversions] = await Promise.all([read(LANDING_VISITS_QUERY), read(LANDING_CONVERSIONS_QUERY)]);
  return sessions === null || conversions === null || sessions === 0 ? null : { sessions, conversions };
}

export type Windows = {
  readonly before: { readonly from: string; readonly to: string };
  readonly after: { readonly from: string; readonly to: string };
  readonly due: Date;
};

export function measurementWindows(input: {
  readonly executedAt: Date;
  readonly windowDays: number;
  readonly timeZone: string;
}): Windows {
  const start = localDate(input.executedAt, input.timeZone);
  const end = addDays(start, input.windowDays);
  return {
    before: { from: addDays(start, -input.windowDays), to: start },
    after: { from: start, to: end },
    due: zonedMidnight(end, input.timeZone),
  };
}

export async function executedAt(deps: Pick<ActionDeps, "db">, ref: ActionRef): Promise<Date | null> {
  const [executed] = await latestEvents(deps.db, { ...ref, type: "executed" });
  return executed?.at ?? null;
}

type LandingData = "ready" | "waiting" | "missing";

async function landingData(
  deps: ActionDeps,
  input: { readonly clientId: string; readonly windows: Windows },
): Promise<LandingData> {
  const table = cleanTablesFor(input.clientId).landingPageEventsDaily;
  const [row] = await deps.db.select({ last: sql<string | null>`max(${table.date})::text` }).from(table);
  const last = localDateSchema.nullable().parse(row?.last ?? null);
  const { after, due } = input.windows;
  const waited = deps.now().getTime() - due.getTime();
  if (last !== null && last >= addDays(after.to, -1)) return "ready";
  return waited < LIMITS.pageFixDataWaitDays * DAY_MS ? "waiting" : "missing";
}

async function judgeLanding(deps: ActionDeps, query: Reading, windows: Windows): Promise<Judgement> {
  const [before, after] = await Promise.all([
    landingSample(deps, query, windows.before),
    landingSample(deps, query, windows.after),
  ]);
  return judgeRates({ before, after });
}

export async function measureAction(deps: ActionDeps, ref: ActionRef): Promise<Counts> {
  const action = await loadAction(deps.db, ref);
  if (action?.status !== "measuring") return { skipped: `action is ${action?.status ?? "missing"}` };
  const at = await executedAt(deps, ref);
  if (at === null) return { skipped: "no executed event" };
  const timeZone = await clientTimeZone(deps.db, ref.clientId);
  const { measurement } = action;
  const windows = measurementWindows({ executedAt: at, windowDays: measurement.window_days, timeZone });
  if (deps.now() < windows.due) return { skipped: "window still open" };
  const landing = measurement.query_id === LANDING_CONVERSION_QUERY;
  const data = landing ? await landingData(deps, { clientId: ref.clientId, windows }) : "ready";
  if (data === "waiting") return { skipped: "waiting for the last days of landing page data" };
  const query = { clientId: ref.clientId, timeZone, queryId: measurement.query_id, params: measurement.params };
  const [before, after] = await Promise.all([
    measureValue(deps.db, { ...query, window: windows.before }),
    data === "missing" ? null : measureValue(deps.db, { ...query, window: windows.after }),
  ]);
  const judged =
    landing && data === "ready"
      ? await judgeLanding(deps, query, windows)
      : judge({ queryId: measurement.query_id, before, after });
  await transition(deps.db, ref, {
    from: ["measuring"],
    to: judged.status,
    event: {
      type: "measured",
      payload: {
        outcome: judged.outcome,
        metric: measurement.metric,
        query_id: measurement.query_id,
        time_zone: timeZone,
        before: { ...windows.before, value: before },
        after: { ...windows.after, value: after },
        change: judged.change,
        change_pct: judged.changePct,
        ...(judged.cause === undefined ? {} : { cause: judged.cause }),
      },
    },
    at: deps.now(),
  });
  return { outcome: judged.outcome };
}

const GUARDRAIL_QUERIES: ReadonlyMap<string, string> = new Map([
  ["cpa_paise", "campaign_cpa"],
  ["cost_per_lead_paise", "campaign_cost_per_lead"],
  ["spend_paise", "campaign_spend"],
  ["spend", "campaign_spend"],
]);
export const BREACH_NOTE = "guardrail_breach";
const breachSchema = z.object({ kind: z.literal(BREACH_NOTE) });

type Guardrail = NonNullable<Measurement["guardrail"]>;

function breached(guardrail: Guardrail, value: number): boolean {
  switch (guardrail.op) {
    case ">":
      return value > guardrail.value;
    case ">=":
      return value >= guardrail.value;
    case "<":
      return value < guardrail.value;
    case "<=":
      return value <= guardrail.value;
    default: {
      const unreachable: never = guardrail.op;
      return unreachable;
    }
  }
}

function revertProposal(action: StoredAction, brief: string): Proposal {
  const { proposal } = action;
  switch (proposal.type) {
    case "budget_shift":
      return { ...proposal, from: proposal.to, to: proposal.from };
    case "pause_ads":
      return { type: "resume_ads", executor: proposal.executor, targets: proposal.targets };
    case "resume_ads":
      return { type: "pause_ads", executor: proposal.executor, targets: proposal.targets };
    default:
      return { type: "investigate", executor: "none", brief };
  }
}

export function revertAction(
  action: StoredAction,
  breach: { readonly guardrail: Guardrail; readonly queryId: string; readonly value: number },
): ActionInput {
  const { guardrail } = breach;
  const campaign = guardrail.campaign ?? "the account";
  const finding = `Guardrail broken: ${guardrail.metric} on ${campaign} is ${Math.round(breach.value)}, limit ${guardrail.op} ${guardrail.value}, after "${action.title}" was executed.`;
  return actionSchema.parse({
    client_id: action.clientId,
    check: action.checkKey,
    title: `Revert: ${action.title}`.slice(0, LIMITS.actionTitleChars),
    priority: "high",
    est_impact_paise_month: null,
    impact_kind: "protects_spend",
    confidence: "medium",
    finding: finding.slice(0, LIMITS.actionFindingChars),
    reasoning: [`The approved change set a guardrail of ${guardrail.metric} ${guardrail.op} ${guardrail.value}.`],
    evidence: [
      {
        source: "sql",
        query: `measurement query ${breach.queryId}`,
        rows: 1,
        snapshot: [{ campaign, value: breach.value }],
      },
    ],
    proposal: revertProposal(action, finding.slice(0, LIMITS.actionFindingChars)),
    measurement: {
      window_days: action.measurement.window_days,
      metric: guardrail.metric,
      query_id: breach.queryId,
      params: { campaigns: [campaign] },
    },
    fingerprint: `${action.checkKey}:revert:${action.id}`,
  });
}

function storeBreach(
  deps: ActionDeps,
  input: { readonly action: StoredAction; readonly revert: ActionInput },
): Promise<boolean> {
  const { action, revert } = input;
  const at = deps.now();
  return deps.db.transaction(async (tx) => {
    await tx
      .select({ id: schema.actions.id })
      .from(schema.actions)
      .where(and(eq(schema.actions.clientId, action.clientId), eq(schema.actions.id, action.id)))
      .for("update");
    const notes = await tx
      .select({ payload: schema.actionEvents.payload })
      .from(schema.actionEvents)
      .where(
        and(
          eq(schema.actionEvents.clientId, action.clientId),
          eq(schema.actionEvents.actionId, action.id),
          eq(schema.actionEvents.type, "note"),
        ),
      );
    if (notes.some((note) => breachSchema.safeParse(note.payload).success)) return false;
    const [created] = await tx
      .insert(schema.actions)
      .values({
        clientId: revert.client_id,
        checkKey: revert.check,
        title: revert.title,
        priority: revert.priority,
        estImpactPaiseMonth: revert.est_impact_paise_month,
        impactKind: revert.impact_kind,
        confidence: revert.confidence,
        finding: revert.finding,
        evidence: revert.evidence,
        reasoning: revert.reasoning,
        proposal: revert.proposal,
        measurement: revert.measurement,
        fingerprint: revert.fingerprint,
        createdAt: at,
        updatedAt: at,
      })
      .onConflictDoNothing()
      .returning({ id: schema.actions.id });
    const revertId = created?.id ?? null;
    const events = [
      {
        clientId: action.clientId,
        actionId: action.id,
        type: "note" as const,
        actor: "system",
        payload: { kind: BREACH_NOTE, finding: revert.finding, revert_action_id: revertId },
        at,
      },
      ...(revertId === null
        ? []
        : [
            {
              clientId: action.clientId,
              actionId: revertId,
              type: "created" as const,
              actor: "system",
              payload: { revert_of: action.id },
              at,
            },
          ]),
    ];
    await tx.insert(schema.actionEvents).values(events);
    return true;
  });
}

export type GuardrailResult = "none" | "unsupported" | "already" | "ok" | "breached";

export async function checkGuardrail(
  deps: ActionDeps,
  input: { readonly action: StoredAction; readonly executedAt: Date; readonly timeZone: string },
): Promise<GuardrailResult> {
  const { action } = input;
  const guardrail = action.measurement.guardrail;
  if (guardrail === undefined) return "none";
  const queryId = GUARDRAIL_QUERIES.get(guardrail.metric);
  if (queryId === undefined || guardrail.campaign === undefined) return "unsupported";
  const ref = { clientId: action.clientId, actionId: action.id };
  const notes = await latestEvents(deps.db, { ...ref, type: "note" });
  if (notes.some((note) => breachSchema.safeParse(note.payload).success)) return "already";
  const from = localDate(input.executedAt, input.timeZone);
  const to = localDate(deps.now(), input.timeZone);
  if (to <= from) return "ok";
  const value = await measureValue(deps.db, {
    clientId: action.clientId,
    timeZone: input.timeZone,
    queryId,
    window: { from, to },
    params: { campaigns: [guardrail.campaign] },
  });
  if (value === null || !breached(guardrail, value)) return "ok";
  const stored = await storeBreach(deps, { action, revert: revertAction(action, { guardrail, queryId, value }) });
  if (!stored) return "already";
  deps.logger.warn("guardrail breached", { clientId: action.clientId, actionId: action.id, metric: guardrail.metric });
  return "breached";
}

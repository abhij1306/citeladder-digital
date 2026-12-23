import {
  actionSchema,
  LIMITS,
  OPEN_ACTION_STATUSES,
  tidyPercents,
  PERSON_ONLY_PROPOSALS,
  type ActionInput,
  type CheckKey,
  type RunStatus,
  type SkillRunStatus,
} from "@citeladder/core";
import { pgErrorCode, pgErrorConstraint, schema, type Database } from "@citeladder/db";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { evidenceMoved, evidenceNumbers, numericValues, unsourcedMentions } from "@citeladder/core/numbers";
import type { RunContext } from "@citeladder/mcp-host";

export const DECLINE_WINDOW_DAYS = 14;
const QUERY_IDS_SHOWN = 30;
const OPEN_LIST_LIMIT = 200;

export type RuleCode =
  | "run_closed"
  | "run_budget_stopped"
  | "schema"
  | "client_mismatch"
  | "check_mismatch"
  | "run_cap"
  | "evidence_numbers"
  | "unknown_query_id"
  | "duplicate_open"
  | "recently_declined"
  | "person_only";

export type Rejection = { readonly rule: RuleCode; readonly reason: string };

export type CreateOutcome =
  | { readonly accepted: true; readonly actionId: string; readonly remainingInRun: number }
  | { readonly accepted: false; readonly rejections: readonly Rejection[] };

export type CreateRequest = {
  readonly run: RunContext;
  readonly input: unknown;
  readonly queryIds: ReadonlySet<string>;
};

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const { actions, actionEvents, agentRuns, skillRuns, skills } = schema;

type RunOwner = {
  readonly kind: "check" | "skill";
  readonly status: RunStatus | SkillRunStatus;
  readonly checkKey: CheckKey;
};

function rejected(...rejections: readonly Rejection[]): CreateOutcome {
  return { accepted: false, rejections };
}

const RUN_MISSING: Rejection = {
  rule: "run_closed",
  reason: "This run does not exist for this client. Stop and end the run.",
};

function runGate(status: RunStatus | SkillRunStatus): Rejection | undefined {
  switch (status) {
    case "running":
      return undefined;
    case "queued":
      return { rule: "run_closed", reason: "This run has not started, so it cannot create Actions yet." };
    case "budget_stopped":
      return {
        rule: "run_budget_stopped",
        reason: "This run reached its token budget, so it can no longer create Actions. Stop working and end the run.",
      };
    case "ok":
    case "failed":
      return {
        rule: "run_closed",
        reason: `This run is already ${status}, so it can no longer create Actions. Stop and end the run.`,
      };
    default: {
      const unreachable: never = status;
      return unreachable;
    }
  }
}

function schemaRejections(issues: readonly { path: readonly PropertyKey[]; message: string }[]): readonly Rejection[] {
  return issues.map((issue) => ({
    rule: "schema",
    reason: `${issue.path.map(String).join(".") || "(action)"}: ${issue.message}. Fix this field and call actions.create again.`,
  }));
}

function numberRejections(action: ActionInput): readonly Rejection[] {
  const evidence = evidenceNumbers(action.evidence);
  const sources = { title: [...evidence, ...numericValues(action.proposal)], finding: evidence };
  return (["title", "finding"] as const).flatMap((field) =>
    unsourcedMentions(action[field], sources[field]).map((mention) => ({
      rule: "evidence_numbers" as const,
      reason: `${field} says "${mention}" but no evidence item contains that number. Add the query row or platform result that shows it to evidence, or remove the number from ${field}.`,
    })),
  );
}

function queryIdRejections(action: ActionInput, queryIds: ReadonlySet<string>): readonly Rejection[] {
  if (queryIds.has(action.measurement.query_id)) return [];
  const known = [...queryIds].toSorted((x, y) => x.localeCompare(y)).slice(0, QUERY_IDS_SHOWN);
  return [
    {
      rule: "unknown_query_id",
      reason: `measurement.query_id "${action.measurement.query_id}" is not a known measurement query. Use one of: ${known.join(", ") || "(none are installed)"}.`,
    },
  ];
}

async function duplicateRejections(tx: Tx, action: ActionInput): Promise<readonly Rejection[]> {
  const [open] = await tx
    .select({ id: actions.id, status: actions.status })
    .from(actions)
    .where(
      and(
        eq(actions.clientId, action.client_id),
        eq(actions.fingerprint, action.fingerprint),
        inArray(actions.status, OPEN_ACTION_STATUSES),
      ),
    )
    .limit(1);
  if (open !== undefined) {
    return [
      {
        rule: "duplicate_open",
        reason: `An Action with fingerprint "${action.fingerprint}" is already open (${open.status}). Do not raise it again; move on to a different finding.`,
      },
    ];
  }
  const [declined] = await tx
    .select({ evidence: actions.evidence, at: actionEvents.at, payload: actionEvents.payload })
    .from(actionEvents)
    .innerJoin(actions, and(eq(actions.clientId, actionEvents.clientId), eq(actions.id, actionEvents.actionId)))
    .where(
      and(
        eq(actions.clientId, action.client_id),
        eq(actions.fingerprint, action.fingerprint),
        eq(actionEvents.type, "declined"),
        gte(actionEvents.at, sql`now() - make_interval(days => ${DECLINE_WINDOW_DAYS})`),
      ),
    )
    .orderBy(desc(actionEvents.at))
    .limit(1);
  if (declined === undefined || evidenceMoved(declined.evidence, action.evidence)) return [];
  const why =
    typeof declined.payload === "object" && declined.payload !== null
      ? Reflect.get(declined.payload, "reason")
      : undefined;
  const because = typeof why === "string" ? ` (reason: ${why})` : "";
  return [
    {
      rule: "recently_declined",
      reason: `A marketer declined "${action.fingerprint}" on ${declined.at.toISOString().slice(0, 10)}${because} and no evidence number has moved by 20% or more since. Do not raise it again within ${DECLINE_WINDOW_DAYS} days unless the numbers change.`,
    },
  ];
}

function tidyBrief(proposal: ActionInput["proposal"]): ActionInput["proposal"] {
  return "brief" in proposal ? { ...proposal, brief: tidyPercents(proposal.brief) } : proposal;
}

function runColumn(owner: RunOwner) {
  return owner.kind === "check" ? actions.runId : actions.skillRunId;
}

async function insertAction(tx: Tx, action: ActionInput, run: { readonly id: string; readonly owner: RunOwner }) {
  const runId = run.id;
  const [row] = await tx
    .insert(actions)
    .values({
      clientId: action.client_id,
      checkKey: action.check,
      ...(run.owner.kind === "check" ? { runId } : { skillRunId: runId }),
      title: tidyPercents(action.title),
      priority: action.priority,
      estImpactPaiseMonth: action.est_impact_paise_month,
      impactKind: action.impact_kind,
      confidence: action.confidence,
      finding: tidyPercents(action.finding),
      evidence: action.evidence,
      reasoning: action.reasoning.map(tidyPercents),
      proposal: tidyBrief(action.proposal),
      measurement: action.measurement,
      fingerprint: action.fingerprint,
    })
    .returning({ id: actions.id });
  if (row === undefined) throw new Error("insert returned no row");
  await tx.insert(actionEvents).values({
    clientId: action.client_id,
    actionId: row.id,
    type: "created",
    actor: "system",
    payload: run.owner.kind === "check" ? { run_id: runId } : { skill_run_id: runId },
  });
  if (run.owner.kind === "skill") return row.id;
  await tx
    .update(agentRuns)
    .set({ actionsRaised: sql`${agentRuns.actionsRaised} + 1` })
    .where(and(eq(agentRuns.clientId, action.client_id), eq(agentRuns.id, runId)));
  return row.id;
}

async function runOwner(tx: Tx, run: RunContext): Promise<RunOwner | undefined> {
  const [check] = await tx
    .select({ status: agentRuns.status, checkKey: agentRuns.checkKey })
    .from(agentRuns)
    .where(and(eq(agentRuns.clientId, run.clientId), eq(agentRuns.id, run.runId)))
    .for("update");
  if (check !== undefined) return { kind: "check", ...check };
  const [skillRun] = await tx
    .select({ status: skillRuns.status, skillKey: skillRuns.skillKey })
    .from(skillRuns)
    .where(and(eq(skillRuns.clientId, run.clientId), eq(skillRuns.id, run.runId)))
    .for("update");
  if (skillRun === undefined) return undefined;
  const [skill] = await tx
    .select({ checkKey: skills.checkKey })
    .from(skills)
    .where(eq(skills.skillKey, skillRun.skillKey));
  return skill === undefined ? undefined : { kind: "skill", status: skillRun.status, checkKey: skill.checkKey };
}

async function createInRun(tx: Tx, request: CreateRequest): Promise<CreateOutcome> {
  const { run } = request;
  const current = await runOwner(tx, run);
  if (current === undefined) return rejected(RUN_MISSING);
  const gate = runGate(current.status);
  if (gate !== undefined) return rejected(gate);

  const parsed = actionSchema.safeParse(request.input);
  if (!parsed.success) return rejected(...schemaRejections(parsed.error.issues));
  const action = parsed.data;
  const owner = ownerRejections(action, run.clientId, current.checkKey);
  if (owner.length > 0) return rejected(...owner);

  const [raised] = await tx
    .select({ n: count() })
    .from(actions)
    .where(and(eq(actions.clientId, run.clientId), eq(runColumn(current), run.runId)));
  const used = raised?.n ?? 0;
  if (used >= LIMITS.actionsPerRun) {
    return rejected({
      rule: "run_cap",
      reason: `This run already created ${LIMITS.actionsPerRun} Actions, the most one run may create. Stop and end the run.`,
    });
  }

  const problems = [
    ...numberRejections(action),
    ...queryIdRejections(action, request.queryIds),
    ...(await duplicateRejections(tx, action)),
  ];
  if (problems.length > 0) return rejected(...problems);
  const actionId = await insertAction(tx, action, { id: run.runId, owner: current });
  return { accepted: true, actionId, remainingInRun: LIMITS.actionsPerRun - used - 1 };
}

function ownerRejections(action: ActionInput, clientId: string, checkKey: CheckKey): readonly Rejection[] {
  return [
    ...(action.client_id === clientId
      ? []
      : [
          {
            rule: "client_mismatch" as const,
            reason: `client_id must be "${clientId}", the client this run belongs to.`,
          },
        ]),
    ...(action.check === checkKey
      ? []
      : [
          {
            rule: "check_mismatch" as const,
            reason: `check must be "${checkKey}", the check whose Actions this run raises.`,
          },
        ]),
    ...(PERSON_ONLY_PROPOSALS.has(action.proposal.type)
      ? [
          {
            rule: "person_only" as const,
            reason: `proposal.type "${action.proposal.type}" is created by a marketer in the Console, never by a run. Raise a creative_brief instead.`,
          },
        ]
      : []),
  ];
}

const UNIQUE_VIOLATION = "23505";
const OPEN_FINGERPRINT_INDEX = "actions_open_fingerprint";

export async function createAction(db: Database, request: CreateRequest): Promise<CreateOutcome> {
  try {
    return await db.transaction((tx) => createInRun(tx, request));
  } catch (error) {
    if (pgErrorCode(error) !== UNIQUE_VIOLATION || pgErrorConstraint(error) !== OPEN_FINGERPRINT_INDEX) throw error;
    return rejected({
      rule: "duplicate_open",
      reason: "Another run opened an Action with this fingerprint a moment ago. Do not raise it again.",
    });
  }
}

export type OpenAction = {
  readonly fingerprint: string;
  readonly check: CheckKey;
  readonly title: string;
  readonly status: string;
  readonly created_at: string;
};

export async function listOpenActions(
  db: Database,
  input: { readonly clientId: string; readonly check?: CheckKey | undefined },
): Promise<readonly OpenAction[]> {
  const rows = await db
    .select({
      fingerprint: actions.fingerprint,
      check: actions.checkKey,
      title: actions.title,
      status: actions.status,
      createdAt: actions.createdAt,
    })
    .from(actions)
    .where(
      and(
        eq(actions.clientId, input.clientId),
        inArray(actions.status, OPEN_ACTION_STATUSES),
        input.check === undefined ? undefined : eq(actions.checkKey, input.check),
      ),
    )
    .orderBy(desc(actions.createdAt))
    .limit(OPEN_LIST_LIMIT);
  return rows.map(({ createdAt, ...row }) => ({ ...row, created_at: createdAt.toISOString() }));
}

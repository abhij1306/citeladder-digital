import {
  capReached,
  capReason,
  LIMITS,
  localDate,
  OPEN_SKILL_RUN_STATUSES,
  SKILL_RESERVE_USD_MICROS_PER_TOKEN,
  skillInputsSchema,
  usdMicrosToPaise,
  zonedMidnight,
  type CheckKey,
  type SkillCap,
  type SkillInputs,
  type SkillInputValues,
  type SkillReport,
  type SkillRunStatus,
} from "@citeladder/core";
import { and, desc, eq, gte, inArray, lt, ne, notInArray, sql } from "drizzle-orm";
import { cleanTablesFor } from "./clean.ts";
import type { Database } from "./connection.ts";
import { pgErrorCode, pgErrorConstraint, UNIQUE_VIOLATION } from "./errors.ts";
import { actions, auditLog, checks, clients, skillRuns, skills, users } from "./schema.ts";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Database | Tx;

export type SkillDefinitionRow = {
  readonly skillKey: string;
  readonly title: string;
  readonly description: string;
  readonly checkKey: CheckKey;
  readonly inputsSchema: SkillInputs;
  readonly tokenBudget: number;
  readonly version: number;
};

export async function syncSkills(db: Database, rows: readonly SkillDefinitionRow[]): Promise<void> {
  const keys = rows.map((row) => row.skillKey);
  await db.transaction(async (tx) => {
    if (rows.length > 0) {
      await tx
        .insert(skills)
        .values(rows.map((row) => ({ ...row, updatedAt: new Date() })))
        .onConflictDoUpdate({
          target: skills.skillKey,
          set: {
            title: sql`excluded.title`,
            description: sql`excluded.description`,
            checkKey: sql`excluded.check_key`,
            inputsSchema: sql`excluded.inputs_schema`,
            enabled: true,
            tokenBudget: sql`excluded.token_budget`,
            version: sql`excluded.version`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    }
    const removed = keys.length === 0 ? undefined : notInArray(skills.skillKey, keys);
    await tx.update(skills).set({ enabled: false, updatedAt: new Date() }).where(removed);
  });
}

export async function skillInputsOf(db: Database, skillKey: string): Promise<SkillInputs | undefined> {
  const [row] = await db.select({ inputs: skills.inputsSchema }).from(skills).where(eq(skills.skillKey, skillKey));
  return row === undefined ? undefined : skillInputsSchema.parse(row.inputs);
}

export type SpendScope = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly now: Date;
  readonly inrPerUsd: number;
};

function todayStart(scope: SpendScope): Date {
  return zonedMidnight(localDate(scope.now, scope.timeZone), scope.timeZone);
}

export async function skillCap(db: Reader, scope: SpendScope & { readonly exceptRunId?: string }): Promise<SkillCap> {
  const freshSince = new Date(scope.now.getTime() - LIMITS.skillStaleMinutes * 60_000);
  const open = [
    eq(skillRuns.clientId, scope.clientId),
    inArray(skillRuns.status, OPEN_SKILL_RUN_STATUSES),
    gte(skillRuns.startedAt, freshSince),
  ];
  const others = scope.exceptRunId === undefined ? open : [...open, ne(skillRuns.id, scope.exceptRunId)];
  const [[spent], [reserved], [client]] = await Promise.all([
    db
      .select({ micros: sql<string>`coalesce(sum(${skillRuns.costUsdMicros}), 0)` })
      .from(skillRuns)
      .where(and(eq(skillRuns.clientId, scope.clientId), gte(skillRuns.startedAt, todayStart(scope)))),
    db
      .select({ tokens: sql<string>`coalesce(sum(${skills.tokenBudget}), 0)` })
      .from(skillRuns)
      .innerJoin(skills, eq(skills.skillKey, skillRuns.skillKey))
      .where(and(...others)),
    db.select({ cap: clients.skillDailyCapPaise }).from(clients).where(eq(clients.id, scope.clientId)),
  ]);
  return {
    spentPaise: usdMicrosToPaise(Number(spent?.micros ?? 0), scope.inrPerUsd),
    reservedPaise: usdMicrosToPaise(
      Number(reserved?.tokens ?? 0) * SKILL_RESERVE_USD_MICROS_PER_TOKEN,
      scope.inrPerUsd,
    ),
    capPaise: client?.cap ?? 0,
  };
}

export type SkillRefusal = "unknown_skill" | "disabled" | "not_for_client" | "running" | "daily_cap";

export type SkillRunRequest =
  | { readonly kind: "queued"; readonly runId: string }
  | { readonly kind: "refused"; readonly reason: SkillRefusal; readonly message: string };

const OPEN_RUN_INDEX = "skill_runs_one_open";
const ALREADY_RUNNING = "This skill is already queued or running for this client. Wait for that run to finish.";

function clientChecks(db: Reader, clientId: string) {
  return db.select({ checkKey: checks.checkKey }).from(checks).where(eq(checks.clientId, clientId));
}

function refused(reason: SkillRefusal, message: string): SkillRunRequest {
  return { kind: "refused", reason, message };
}

async function closeStaleRuns(tx: Tx, scope: { readonly clientId: string; readonly now: Date }) {
  const before = new Date(scope.now.getTime() - LIMITS.skillStaleMinutes * 60_000);
  await tx
    .update(skillRuns)
    .set({ status: "failed", finishedAt: scope.now, error: "abandoned: the run did not finish in time" })
    .where(
      and(
        eq(skillRuns.clientId, scope.clientId),
        inArray(skillRuns.status, OPEN_SKILL_RUN_STATUSES),
        lt(skillRuns.startedAt, before),
      ),
    );
}

async function requestInTransaction(
  tx: Tx,
  input: SpendScope & {
    readonly skillKey: string;
    readonly inputs: SkillInputValues;
    readonly startedBy: { readonly id: string; readonly email: string };
  },
): Promise<SkillRunRequest> {
  const lockKey = `skill_run:${input.clientId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${lockKey}))`);
  const [skill] = await tx
    .select({ enabled: skills.enabled, forClient: inArray(skills.checkKey, clientChecks(tx, input.clientId)) })
    .from(skills)
    .where(eq(skills.skillKey, input.skillKey));
  if (skill === undefined) return refused("unknown_skill", "This skill is not installed.");
  if (!skill.enabled) return refused("disabled", "This skill is turned off.");
  if (skill.forClient !== true) return refused("not_for_client", "This skill does not apply to this kind of client.");
  await closeStaleRuns(tx, input);
  const cap = await skillCap(tx, input);
  if (capReached(cap)) return refused("daily_cap", capReason(cap));
  const [created] = await tx
    .insert(skillRuns)
    .values({
      clientId: input.clientId,
      skillKey: input.skillKey,
      inputs: input.inputs,
      startedBy: input.startedBy.id,
      startedAt: input.now,
    })
    .returning({ id: skillRuns.id });
  if (created === undefined) throw new Error("skill run insert returned no row");
  await tx.insert(auditLog).values({
    actor: input.startedBy.email,
    verb: "skill.run",
    target: `client:${input.clientId}`,
    payload: { skill: input.skillKey, run_id: created.id, inputs: input.inputs },
  });
  return { kind: "queued", runId: created.id };
}

export async function requestSkillRun(
  db: Database,
  input: Parameters<typeof requestInTransaction>[1],
): Promise<SkillRunRequest> {
  try {
    return await db.transaction((tx) => requestInTransaction(tx, input));
  } catch (error) {
    if (pgErrorCode(error) === UNIQUE_VIOLATION && pgErrorConstraint(error) === OPEN_RUN_INDEX) {
      return refused("running", ALREADY_RUNNING);
    }
    throw error;
  }
}

export async function failQueuedSkillRun(
  db: Database,
  input: { readonly clientId: string; readonly runId: string; readonly error: string; readonly now: Date },
): Promise<void> {
  await db
    .update(skillRuns)
    .set({ status: "failed", finishedAt: input.now, error: input.error })
    .where(and(eq(skillRuns.clientId, input.clientId), eq(skillRuns.id, input.runId), eq(skillRuns.status, "queued")));
}

export type SkillRunSummary = {
  readonly id: string;
  readonly skillKey: string;
  readonly status: SkillRunStatus;
  readonly inputs: SkillInputValues;
  readonly startedBy: string;
  readonly startedAt: Date;
  readonly finishedAt: Date | null;
  readonly costUsdMicros: number;
};

const summaryColumns = {
  id: skillRuns.id,
  skillKey: skillRuns.skillKey,
  status: skillRuns.status,
  inputs: skillRuns.inputs,
  startedBy: users.name,
  startedAt: skillRuns.startedAt,
  finishedAt: skillRuns.finishedAt,
  costUsdMicros: skillRuns.costUsdMicros,
};

export type SkillCard = {
  readonly skillKey: string;
  readonly title: string;
  readonly description: string;
  readonly inputs: SkillInputs;
  readonly enabled: boolean;
  readonly lastRun: SkillRunSummary | null;
  readonly costTodayUsdMicros: number;
};

export type SkillBoard = { readonly skills: readonly SkillCard[]; readonly cap: SkillCap; readonly blocked: boolean };

export async function skillBoard(db: Database, scope: SpendScope): Promise<SkillBoard> {
  const [rows, lastRuns, today, cap] = await Promise.all([
    db
      .select()
      .from(skills)
      .where(inArray(skills.checkKey, clientChecks(db, scope.clientId)))
      .orderBy(skills.title),
    db
      .selectDistinctOn([skillRuns.skillKey], summaryColumns)
      .from(skillRuns)
      .innerJoin(users, eq(users.id, skillRuns.startedBy))
      .where(eq(skillRuns.clientId, scope.clientId))
      .orderBy(skillRuns.skillKey, desc(skillRuns.startedAt)),
    db
      .select({ skillKey: skillRuns.skillKey, micros: sql<string>`sum(${skillRuns.costUsdMicros})` })
      .from(skillRuns)
      .where(and(eq(skillRuns.clientId, scope.clientId), gte(skillRuns.startedAt, todayStart(scope))))
      .groupBy(skillRuns.skillKey),
    skillCap(db, scope),
  ]);
  const last = new Map(lastRuns.map((run) => [run.skillKey, run]));
  const spent = new Map(today.map((row) => [row.skillKey, Number(row.micros)]));
  return {
    skills: rows.map((row) => ({
      skillKey: row.skillKey,
      title: row.title,
      description: row.description,
      inputs: skillInputsSchema.parse(row.inputsSchema),
      enabled: row.enabled,
      lastRun: last.get(row.skillKey) ?? null,
      costTodayUsdMicros: spent.get(row.skillKey) ?? 0,
    })),
    cap,
    blocked: capReached(cap),
  };
}

export async function skillRunHistory(
  db: Database,
  input: { readonly clientId: string; readonly skillKey?: string | undefined; readonly page: number },
): Promise<{ readonly runs: readonly SkillRunSummary[]; readonly hasMore: boolean }> {
  const rows = await db
    .select(summaryColumns)
    .from(skillRuns)
    .innerJoin(users, eq(users.id, skillRuns.startedBy))
    .where(
      and(
        eq(skillRuns.clientId, input.clientId),
        input.skillKey === undefined ? undefined : eq(skillRuns.skillKey, input.skillKey),
      ),
    )
    .orderBy(desc(skillRuns.startedAt), desc(skillRuns.id))
    .limit(LIMITS.skillRunRows + 1)
    .offset((input.page - 1) * LIMITS.skillRunRows);
  return { runs: rows.slice(0, LIMITS.skillRunRows), hasMore: rows.length > LIMITS.skillRunRows };
}

export type SkillRunDetail = SkillRunSummary & {
  readonly clientId: string;
  readonly title: string;
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly report: SkillReport | null;
  readonly reportMd: string | null;
  readonly error: string | null;
  readonly actions: readonly { readonly id: string; readonly title: string; readonly status: string }[];
};

export async function skillRunDetail(db: Database, runId: string): Promise<SkillRunDetail | null> {
  const [row] = await db
    .select({
      ...summaryColumns,
      clientId: skillRuns.clientId,
      title: skills.title,
      tokensIn: skillRuns.tokensIn,
      tokensOut: skillRuns.tokensOut,
      report: skillRuns.report,
      reportMd: skillRuns.reportMd,
      error: skillRuns.error,
    })
    .from(skillRuns)
    .innerJoin(users, eq(users.id, skillRuns.startedBy))
    .innerJoin(skills, eq(skills.skillKey, skillRuns.skillKey))
    .where(eq(skillRuns.id, runId));
  if (row === undefined) return null;
  const raised = await db
    .select({ id: actions.id, title: actions.title, status: actions.status })
    .from(actions)
    .where(and(eq(actions.clientId, row.clientId), eq(actions.skillRunId, runId)))
    .orderBy(actions.createdAt)
    .limit(LIMITS.actionsPerRun);
  return { ...row, actions: raised };
}

export type SkillCampaignChoice = { readonly ref: string; readonly name: string; readonly platform: string };
export type SkillProductChoice = { readonly id: string; readonly title: string };
export type SkillChoices = {
  readonly campaigns: readonly SkillCampaignChoice[];
  readonly products: readonly SkillProductChoice[];
};

export async function skillChoices(db: Database, clientId: string): Promise<SkillChoices> {
  const { campaigns, products } = cleanTablesFor(clientId);
  const [campaignRows, productRows] = await Promise.all([
    db
      .select({
        ref: sql<string>`${campaigns.platform} || ':' || ${campaigns.campaignId}`,
        name: campaigns.name,
        platform: campaigns.platform,
      })
      .from(campaigns)
      .orderBy(campaigns.name, campaigns.campaignId)
      .limit(LIMITS.skillChoiceRows),
    db
      .select({ id: products.productId, title: products.title })
      .from(products)
      .orderBy(products.title, products.productId)
      .limit(LIMITS.skillChoiceRows),
  ]);
  return { campaigns: campaignRows, products: productRows };
}

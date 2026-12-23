import {
  controlSpan,
  LIMITS,
  localDateSchema,
  type NewPageTest,
  type PageTestEvidence,
  type PageTestPlan,
  type PageTestUpdate,
  type TestSide,
  OTHER_PAGES,
} from "@citeladder/core";
import { and, desc, eq, gte, isNotNull, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject } from "./insights.ts";
import { pageTests } from "./schema.ts";

export type PageTestRow = typeof pageTests.$inferSelect;
export type PageTestRecord = { readonly test: PageTestRow; readonly evidence: PageTestEvidence };
type Scope = { readonly clientId: string; readonly today: string };

const count = z.coerce.number().int().nonnegative();
const sideSchema = z.object({
  id: z.uuid(),
  side: z.enum(["control", "variant"]),
  sessions: count,
  conversions: count,
  days: count,
});
const coverageSchema = z.object({ goals: z.array(z.string()).nullable(), last_day: localDateSchema.nullable() });

export function planOf(test: PageTestRow): PageTestPlan {
  return {
    design: test.design,
    startsOn: test.startsOn,
    endsOn: test.endsOn,
    liftPercent: test.liftPercent,
    cancelled: test.cancelledAt !== null,
  };
}

function windowsOf(test: PageTestRow) {
  const before = controlSpan(test);
  return [
    { id: test.id, side: "control", page: test.page, goal: test.goal, first_day: before.from, last_day: before.to },
    {
      id: test.id,
      side: "variant",
      page: test.variantPage ?? test.page,
      goal: test.goal,
      first_day: test.startsOn,
      last_day: test.endsOn,
    },
  ];
}

function enteredSide(sessions: number | null, conversions: number | null): TestSide | null {
  return sessions === null || conversions === null ? null : { sample: { sessions, conversions }, days: 0 };
}

type Reader = Pick<Database, "execute">;

async function measuredSides(db: Reader, clientId: string, tests: readonly PageTestRow[]) {
  const windows = tests.flatMap(windowsOf);
  if (windows.length === 0) return [];
  const events = cleanObject(clientId, "landing_page_events_daily");
  const rows = await db.execute(sql`
    select w.id, w.side,
      coalesce(sum(e.sessions) filter (where e.event = 'session'), 0) as sessions,
      coalesce(sum(e.sessions) filter (where e.event = w.goal), 0) as conversions,
      (select count(distinct d.date) from ${events} d
        where d.landing_page <> ${OTHER_PAGES} and d.date between w.first_day and w.last_day) as days
    from jsonb_to_recordset(${JSON.stringify(windows)}::jsonb)
      as w(id uuid, side text, page text, goal text, first_day date, last_day date)
    left join ${events} e
      on e.landing_page = w.page and e.date between w.first_day and w.last_day and e.event in ('session', w.goal)
    group by w.id, w.side, w.first_day, w.last_day`);
  return rows.map((row) => sideSchema.parse(row));
}

async function withEvidence(
  db: Database,
  scope: Scope,
  tests: readonly PageTestRow[],
): Promise<readonly PageTestRecord[]> {
  const events = cleanObject(scope.clientId, "landing_page_events_daily");
  const measuredTests = tests.filter((test) => test.design !== "entered");
  const [sides, coverage] = await db.transaction(
    async (tx) =>
      [
        await measuredSides(tx, scope.clientId, measuredTests),
        await tx.execute(sql`select array_agg(distinct event) as goals, max(date)::text as last_day from ${events}`),
      ] as const,
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
  const { goals, last_day: dataThrough } = coverageSchema.parse(coverage[0]);
  return tests.map((test) => {
    const measured = (side: "control" | "variant"): TestSide | null => {
      const row = sides.find((candidate) => candidate.id === test.id && candidate.side === side);
      if (row === undefined) return null;
      return { sample: { sessions: row.sessions, conversions: row.conversions }, days: row.days };
    };
    const entered = test.design === "entered";
    return {
      test,
      evidence: {
        today: scope.today,
        dataThrough,
        goalSeen: entered || (goals ?? []).includes(test.goal),
        control: entered ? enteredSide(test.controlSessions, test.controlConversions) : measured("control"),
        variant: entered ? enteredSide(test.variantSessions, test.variantConversions) : measured("variant"),
      },
    };
  });
}

export async function listPageTests(db: Database, scope: Scope): Promise<readonly PageTestRecord[]> {
  const rows = await db
    .select()
    .from(pageTests)
    .where(eq(pageTests.clientId, scope.clientId))
    .orderBy(desc(pageTests.startsOn), desc(pageTests.createdAt))
    .limit(LIMITS.pageTestsShown);
  return withEvidence(db, scope, rows);
}

export async function pageTestById(
  db: Database,
  scope: Scope & { readonly testId: string },
): Promise<PageTestRecord | undefined> {
  const rows = await db
    .select()
    .from(pageTests)
    .where(and(eq(pageTests.clientId, scope.clientId), eq(pageTests.id, scope.testId)));
  const [record] = await withEvidence(db, scope, rows);
  return record;
}

export async function createPageTest(
  db: Database,
  input: { readonly clientId: string; readonly userId: string; readonly test: NewPageTest },
): Promise<string> {
  const [row] = await db
    .insert(pageTests)
    .values({ ...input.test, clientId: input.clientId, createdBy: input.userId })
    .returning({ id: pageTests.id });
  if (row === undefined) throw new Error("page test insert returned no row");
  return row.id;
}

type Change = { readonly set: Partial<typeof pageTests.$inferInsert>; readonly when: SQL | undefined };

function changeFor(update: PageTestUpdate, by: { readonly userId: string; readonly today: string }): Change {
  switch (update.kind) {
    case "results":
      return {
        set: {
          controlSessions: update.control.sessions,
          controlConversions: update.control.conversions,
          variantSessions: update.variant.sessions,
          variantConversions: update.variant.conversions,
        },
        when: and(eq(pageTests.design, "entered"), isNull(pageTests.decision), lt(pageTests.endsOn, by.today)),
      };
    case "decision":
      return {
        set: {
          decision: update.decision,
          decisionNote: update.note === "" ? null : update.note,
          decidedBy: by.userId,
          decidedAt: new Date(),
        },
        when: and(
          isNull(pageTests.decision),
          lt(pageTests.endsOn, by.today),
          or(ne(pageTests.design, "entered"), isNotNull(pageTests.variantSessions)),
        ),
      };
    case "cancel":
      return { set: { cancelledAt: new Date() }, when: gte(pageTests.endsOn, by.today) };
    default: {
      const unreachable: never = update;
      return unreachable;
    }
  }
}

export async function updatePageTest(
  db: Database,
  input: Scope & { readonly testId: string; readonly userId: string; readonly update: PageTestUpdate },
): Promise<boolean> {
  const { set, when } = changeFor(input.update, { userId: input.userId, today: input.today });
  const rows = await db
    .update(pageTests)
    .set(set)
    .where(
      and(eq(pageTests.clientId, input.clientId), eq(pageTests.id, input.testId), isNull(pageTests.cancelledAt), when),
    )
    .returning({ id: pageTests.id });
  return rows.length > 0;
}

import { newPageTestSchema, readPageTest } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { cleanObject } from "./insights.ts";
import { createPageTest, listPageTests, pageTestById, planOf, updatePageTest } from "./page-tests.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const TODAY = "2026-12-05";
const base = {
  hypothesis: "A clearer headline gets more orders",
  change: "New headline",
  page: "/products/quilt",
  goal: "purchase",
  startsOn: "2026-11-15",
  endsOn: "2026-11-28",
  liftPercent: 20,
};

describe.skipIf(adminUrl === undefined)("page tests", () => {
  let database: TestDatabase;
  let clientId: string;
  let other: string;
  let userId: string;

  const create = (change: Record<string, unknown>) =>
    createPageTest(database.db, { clientId, userId, test: newPageTestSchema.parse({ ...base, ...change }) });
  const read = (testId: string) => pageTestById(database.db, { clientId, testId, today: TODAY });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_a`;
    other = `${database.prefix}_b`;
    for (const slug of [clientId, other]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
    const [user] = await database.db.$client<{ id: string }[]>`
      insert into core.users (email, name, role) values ('tests@example.test', 'Tester', 'marketer') returning id`;
    userId = user?.id ?? "";
    await database.db.execute(sql`
      insert into ${cleanObject(clientId, "landing_page_events_daily")} (date, landing_page, device, event, sessions)
      select d::date, p.page, 'mobile', p.event, p.sessions
      from generate_series('2026-11-01'::date, '2026-12-04'::date, interval '1 day') d
      cross join lateral (values
        ('/products/quilt', 'session', 1000),
        ('/products/quilt', 'purchase', case when d < '2026-11-15' then 20 else 30 end),
        ('/products/quilt-b', 'session', 500),
        ('/products/quilt-b', 'purchase', 10)) p(page, event, sessions)`);
  });

  afterAll(() => database.close());

  it("measures a before and after test from the days before and during it", async () => {
    const record = await read(await create({ design: "before_after" }));
    expect(record?.evidence).toMatchObject({
      dataThrough: "2026-12-04",
      goalSeen: true,
      control: { sample: { sessions: 14_000, conversions: 280 }, days: 14 },
      variant: { sample: { sessions: 14_000, conversions: 420 }, days: 14 },
    });
    if (record === undefined) throw new Error("test not found");
    expect(readPageTest(planOf(record.test), record.evidence).state).toBe("better");
  });

  it("measures two pages over the same days", async () => {
    const record = await read(await create({ design: "two_pages", variantPage: "/products/quilt-b" }));
    expect(record?.evidence.control?.sample).toEqual({ sessions: 14_000, conversions: 420 });
    expect(record?.evidence.variant?.sample).toEqual({ sessions: 7_000, conversions: 140 });
  });

  it("takes typed-in results once, only for a finished outside test", async () => {
    const results = {
      kind: "results" as const,
      control: { sessions: 900, conversions: 30 },
      variant: { sessions: 910, conversions: 44 },
    };
    const entered = await create({ design: "entered", resultSource: "Split testing tool" });
    const scope = { clientId, userId, testId: entered };
    expect(await updatePageTest(database.db, { ...scope, today: "2026-11-28", update: results })).toBe(false);
    expect(await updatePageTest(database.db, { ...scope, today: TODAY, update: results })).toBe(true);
    expect((await read(entered))?.evidence.variant?.sample).toEqual({ sessions: 910, conversions: 44 });
    const measured = { ...scope, testId: await create({ design: "before_after" }) };
    expect(await updatePageTest(database.db, { ...measured, today: TODAY, update: results })).toBe(false);
  });

  it("records a decision after the end and refuses to cancel a finished test", async () => {
    const testId = await create({ design: "before_after" });
    const scope = { clientId, userId, testId };
    const decision = { kind: "decision" as const, decision: "keep" as const, note: "Clear gain" };
    expect(await updatePageTest(database.db, { ...scope, today: "2026-11-20", update: decision })).toBe(false);
    expect(await updatePageTest(database.db, { ...scope, today: TODAY, update: { kind: "cancel" } })).toBe(false);
    expect(await updatePageTest(database.db, { ...scope, today: TODAY, update: decision })).toBe(true);
    const second = { ...decision, decision: "revert" as const, note: "" };
    expect(await updatePageTest(database.db, { ...scope, today: TODAY, update: second })).toBe(false);
    expect((await read(testId))?.test).toMatchObject({ decision: "keep", decisionNote: "Clear gain" });
  });

  it("takes no decision on an outside test before its results are in", async () => {
    const scope = {
      clientId,
      userId,
      today: TODAY,
      testId: await create({ design: "entered", resultSource: "Split testing tool" }),
    };
    const decision = { kind: "decision" as const, decision: "keep" as const, note: "" };
    const side = { sessions: 900, conversions: 30 };
    expect(await updatePageTest(database.db, { ...scope, update: decision })).toBe(false);
    expect(
      await updatePageTest(database.db, { ...scope, update: { kind: "results", control: side, variant: side } }),
    ).toBe(true);
    expect(await updatePageTest(database.db, { ...scope, update: decision })).toBe(true);
  });

  it("counts a day without page details as missing", async () => {
    await database.db.execute(sql`
      insert into ${cleanObject(other, "landing_page_events_daily")} (date, landing_page, device, event, sessions)
      select d::date, case when d < '2026-11-15' then '(other)' else '/products/quilt' end, 'mobile', e, 100
      from generate_series('2026-11-01'::date, '2026-11-28'::date, interval '1 day') d,
        unnest(array['session', 'purchase']) e`);
    const testId = await createPageTest(database.db, {
      clientId: other,
      userId,
      test: newPageTestSchema.parse({ ...base, design: "before_after" }),
    });
    const record = await pageTestById(database.db, { clientId: other, testId, today: TODAY });
    expect(record?.evidence).toMatchObject({ control: { days: 0 }, variant: { days: 14 } });
    await database.db.execute(sql`delete from core.page_tests where id = ${testId}`);
  });

  it("keeps one client's tests away from another", async () => {
    const testId = await create({ design: "before_after" });
    expect(await pageTestById(database.db, { clientId: other, testId, today: TODAY })).toBeUndefined();
    expect(await listPageTests(database.db, { clientId: other, today: TODAY })).toEqual([]);
    const update = { clientId: other, testId, userId, today: "2026-11-20", update: { kind: "cancel" as const } };
    expect(await updatePageTest(database.db, update)).toBe(false);
  });
});

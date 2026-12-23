import type { NewPlanItem, PlanChange } from "@citeladder/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { actionsNotPlanned, addPlanItem, changePlanItem, planItemsFrom } from "./plan.ts";
import { actionEvents, actions, auditLog } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { createUser } from "./users.ts";

const adminUrl = testDatabaseUrl();
const shared = { why: null, metric: null, dueOn: "2026-12-20" } as const;

function work(title: string, change: Partial<Extract<NewPlanItem, { kind: "work" }>> = {}): NewPlanItem {
  return { kind: "work", title, status: "planned", outcome: null, doneOn: null, ...shared, ...change };
}

describe.skipIf(adminUrl === undefined)("the growth plan", () => {
  let database: TestDatabase;
  let actor: { id: string; email: string };
  let mine: string;
  let other: string;

  const raise = async (clientId: string, title: string) => {
    const [row] = await database.db
      .insert(actions)
      .values({
        clientId,
        checkKey: "revenue_truth",
        title,
        priority: "high",
        impactKind: "revenue",
        confidence: "high",
        finding: "f",
        evidence: [],
        reasoning: [],
        proposal: {},
        measurement: {},
        fingerprint: title,
      })
      .returning({ id: actions.id });
    return row?.id ?? "";
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    const email = "plan@example.com";
    actor = { email, id: await createUser(database.db, { user: { email, name: "P", role: "admin" }, actor: "t" }) };
    mine = `${database.prefix}_mine`;
    other = `${database.prefix}_other`;
    await createClient(database.db, { client: { slug: mine, name: "Mine" }, actor: "t" });
    await createClient(database.db, { client: { slug: other, name: "Other" }, actor: "t" });
  });

  afterAll(() => database.close());

  it("follows an Action's title, status and measured result, and takes each Action once", async () => {
    const { db } = database;
    const actionId = await raise(mine, "Move budget");
    const item: NewPlanItem = { kind: "action", actionId, ...shared, metric: "spend" };
    expect((await actionsNotPlanned(db, mine)).map((row) => row.id)).toEqual([actionId]);
    expect(await addPlanItem(db, { clientId: mine, actor, item })).toBe("saved");
    expect(await addPlanItem(db, { clientId: mine, actor, item })).toBe("exists");
    expect(await actionsNotPlanned(db, mine)).toEqual([]);

    await db.update(actions).set({ status: "verified" }).where(eq(actions.id, actionId));
    await db
      .insert(actionEvents)
      .values({ clientId: mine, actionId, type: "measured", actor: "system", payload: { outcome: "improved" } });
    expect(await planItemsFrom(db, { clientId: mine, from: "2026-12-01" })).toMatchObject([
      {
        title: "Move budget",
        metric: "spend",
        source: { kind: "action", actionId, status: "verified", measured: { outcome: "improved" } },
      },
    ]);
    expect(await planItemsFrom(db, { clientId: mine, from: "2027-01-01" })).toEqual([]);
  });

  it("refuses another client's Action and never changes another client's item", async () => {
    const { db } = database;
    const actionId = await raise(other, "Not yours");
    expect(await addPlanItem(db, { clientId: mine, actor, item: { kind: "action", actionId, ...shared } })).toBe(
      "unknown",
    );
    await addPlanItem(db, { clientId: other, actor, item: work("Their shoot") });
    const [theirs] = await planItemsFrom(db, { clientId: other, from: "2026-12-01" });
    const itemId = theirs?.id ?? "";
    expect(await changePlanItem(db, { clientId: mine, actor, itemId, change: { kind: "remove" } })).toBe("unknown");
    expect(await planItemsFrom(db, { clientId: other, from: "2026-12-01" })).toHaveLength(1);
  });

  it("keeps open work in view past its date, lets it finish with a result and logs each step", async () => {
    const { db } = database;
    await addPlanItem(db, { clientId: other, actor, item: work("Late sale", { dueOn: "2026-10-01" }) });
    const late = async () =>
      (await planItemsFrom(db, { clientId: other, from: "2026-12-01" })).find((row) => row.title === "Late sale");
    const itemId = (await late())?.id ?? "";
    expect(itemId).not.toBe("");
    const finished: PlanChange = {
      kind: "work",
      title: "Late sale",
      status: "done",
      outcome: "Sold out",
      doneOn: "2026-12-02",
      ...shared,
    };
    expect(await changePlanItem(db, { clientId: other, actor, itemId, change: finished })).toBe("saved");
    expect((await late())?.source).toEqual({ kind: "work", status: "done", outcome: "Sold out", doneOn: "2026-12-02" });
    const reopened: PlanChange = { ...finished, status: "in_progress" };
    expect(await changePlanItem(db, { clientId: other, actor, itemId, change: reopened })).toBe("saved");
    expect((await late())?.source).toMatchObject({ status: "in_progress", doneOn: null });
    expect(await changePlanItem(db, { clientId: other, actor, itemId, change: { kind: "action", ...shared } })).toBe(
      "unknown",
    );
    expect(await changePlanItem(db, { clientId: other, actor, itemId, change: { kind: "remove" } })).toBe("saved");
    expect(await late()).toBeUndefined();
    const verbs = await db
      .select({ verb: auditLog.verb })
      .from(auditLog)
      .where(eq(auditLog.target, `client:${other}`));
    expect(verbs.map((row) => row.verb)).toEqual([
      "client.create",
      "plan.add",
      "plan.add",
      "plan.change",
      "plan.change",
      "plan.remove",
    ]);
  });
});

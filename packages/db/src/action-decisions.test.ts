import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionBoard, actionDetail } from "./action-board.ts";
import { decideAction, type Decision } from "./action-decisions.ts";
import { createClient } from "./clients.ts";
import { actionEvents, actions, auditLog, users } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const AT = new Date("2026-12-04T05:00:00Z");

const shift = {
  type: "budget_shift",
  executor: "manual_google",
  from: "meta:120000001001",
  to: "google:5000001001",
  amount_paise_month: 1_500_000,
};
const brief = { type: "content_brief", executor: "none", topic: "blankets", brief: "Write a buying guide." };

describe.skipIf(adminUrl === undefined)("Action decisions", () => {
  let database: TestDatabase;
  let clientId: string;
  let actor: { id: string; email: string };

  async function insert(proposal: object, status: "to_review" | "executing" = "to_review"): Promise<string> {
    const [row] = await database.db
      .insert(actions)
      .values({
        clientId,
        checkKey: "revenue_truth",
        title: "Move ₹15,000 from Meta to Shopping",
        priority: "high",
        estImpactPaiseMonth: 4_065_000,
        impactKind: "revenue",
        confidence: "medium",
        finding: "Meta claims 58 orders; 41 match Shopify.",
        evidence: [{ source: "sql", query: "select 1", rows: 1, snapshot: [{ orders: 41 }] }],
        reasoning: ["17 claimed orders have no match."],
        proposal,
        measurement: { window_days: 14, metric: "matched_revenue", query_id: "matched_rev_by_campaign", params: {} },
        fingerprint: `fp-${crypto.randomUUID()}`,
        status,
      })
      .returning({ id: actions.id });
    if (row === undefined) throw new Error("no action");
    return row.id;
  }

  const decide = (actionId: string, decision: Decision) =>
    decideAction(database.db, { ref: { clientId, actionId }, actor, decision }, AT);

  async function events(actionId: string) {
    return database.db
      .select({ type: actionEvents.type, actor: actionEvents.actor, payload: actionEvents.payload })
      .from(actionEvents)
      .where(eq(actionEvents.actionId, actionId))
      .orderBy(asc(actionEvents.at));
  }

  async function status(actionId: string) {
    const [row] = await database.db
      .select({ status: actions.status, proposal: actions.proposal })
      .from(actions)
      .where(eq(actions.id, actionId));
    return row;
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_shop`;
    await createClient(database.db, { client: { slug: clientId, name: "Shop" }, actor: "test" });
    const [user] = await database.db
      .insert(users)
      .values({ email: "asha@cube27.test", name: "Asha Rao", role: "marketer" })
      .returning({ id: users.id, email: users.email });
    if (user === undefined) throw new Error("no user");
    actor = user;
  }, 60_000);

  afterAll(async () => {
    await database.close();
  });

  it("approves with edited amounts, writing the edit and the approval by the marketer", async () => {
    const id = await insert(shift);
    expect(
      await decide(id, { kind: "approve", note: "Keep Meta above ₹20,000", edits: { amount_paise_month: 1_000_000 } }),
    ).toBe("recorded");
    expect(await status(id)).toEqual({ status: "approved", proposal: { ...shift, amount_paise_month: 1_000_000 } });
    expect(await events(id)).toEqual([
      {
        type: "edited",
        actor: actor.id,
        payload: { before: { amount_paise_month: 1_500_000 }, after: { amount_paise_month: 1_000_000 } },
      },
      { type: "approved", actor: actor.id, payload: { note: "Keep Meta above ₹20,000" } },
    ]);
    expect(await decide(id, { kind: "decline", reason: "Too risky" })).toBe("conflict");
    const audit = await database.db
      .select({ verb: auditLog.verb })
      .from(auditLog)
      .where(eq(auditLog.actor, actor.email));
    expect(audit).toEqual([{ verb: "action.approve" }]);
  });

  it("refuses edits to fields the proposal does not have or values it does not accept", async () => {
    const id = await insert(shift);
    expect(await decide(id, { kind: "approve", edits: { target_paise: 100 } })).toBe("invalid");
    expect(await decide(id, { kind: "approve", edits: { amount_paise_month: -5 } })).toBe("invalid");
    expect((await status(id))?.status).toBe("to_review");
  });

  it("declines with a reason and marks a manual Action done", async () => {
    const declined = await insert(shift);
    expect(await decide(declined, { kind: "decline", reason: "Numbers look wrong", note: "Check the UTMs" })).toBe(
      "recorded",
    );
    expect(await events(declined)).toEqual([
      { type: "declined", actor: actor.id, payload: { reason: "Numbers look wrong", note: "Check the UTMs" } },
    ]);
    const waiting = await insert(brief, "executing");
    expect(await decide(waiting, { kind: "done" })).toBe("recorded");
    expect((await status(waiting))?.status).toBe("measuring");
    expect(await decide(await insert(brief), { kind: "done" })).toBe("conflict");
    expect(await decide(await insert(shift, "executing"), { kind: "done" })).toBe("conflict");
    expect(await decide(crypto.randomUUID(), { kind: "done" })).toBe("not_found");
  });

  it("reads the board and the detail with the marketer's name on the timeline", async () => {
    const board = await actionBoard(database.db, { clientId, now: AT });
    expect(board.decided).toEqual({ approved: 1, declined: 1 });
    expect(board.verified).toEqual({ count: 0, gainPaise: 0 });
    expect(board.checks).toBe(11);
    expect(board.rows.filter((row) => row.status === "to_review")).toHaveLength(2);
    const [approved] = board.rows.filter((row) => row.status === "approved");
    const detail = await actionDetail(database.db, { clientId, actionId: approved?.id ?? "" });
    expect(detail?.events.map((event) => [event.type, event.actorName])).toEqual([
      ["approved", "Asha Rao"],
      ["edited", "Asha Rao"],
    ]);
    expect(detail?.proposal).toMatchObject({ amount_paise_month: 1_000_000 });
    expect(await actionDetail(database.db, { clientId: `${clientId}x`, actionId: approved?.id ?? "" })).toBeNull();
  });
});

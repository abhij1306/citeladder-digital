import type { NewPlanItem, ReportSnapshot } from "@citeladder/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agencyDetails, saveAgency } from "./agency.ts";
import { createClient } from "./clients.ts";
import { addPlanItem } from "./plan.ts";
import {
  changeClientReport,
  clientReport,
  clientReportRows,
  createClientReport,
  finishedWork,
  plannedWork,
} from "./reports.ts";
import { actionEvents, actions, auditLog } from "./schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";
import { createUser } from "./users.ts";

const adminUrl = testDatabaseUrl();
const TZ = "Asia/Kolkata";

const snapshot: ReportSnapshot = {
  version: 1,
  takenOn: "2026-12-02",
  through: "2026-11-30",
  wholeMonth: true,
  counted: "orders",
  channelsThrough: "2026-11-30",
  results: [],
  channels: [],
  uncredited: { results: 0, revenuePaise: 0 },
  gaps: [],
  done: [],
  next: [],
};

function work(title: string, dueOn: string, doneOn: string | null = null): NewPlanItem {
  const status = doneOn === null ? "planned" : "done";
  return {
    kind: "work",
    title,
    status,
    outcome: status === "done" ? "Went well." : null,
    why: null,
    metric: null,
    dueOn,
    doneOn,
  };
}

describe.skipIf(adminUrl === undefined)("client reports", () => {
  let database: TestDatabase;
  let actor: { id: string; email: string };
  let mine: string;
  let other: string;

  const executed = async (title: string, input: { at: string; measured?: unknown }) => {
    const [row] = await database.db
      .insert(actions)
      .values({
        clientId: mine,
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
        status: "measuring",
      })
      .returning({ id: actions.id });
    const actionId = row?.id ?? "";
    const event = { clientId: mine, actionId, actor: "t" };
    await database.db
      .insert(actionEvents)
      .values([
        { ...event, type: "executed", at: new Date(input.at), payload: {} },
        ...(input.measured === undefined ? [] : [{ ...event, type: "measured" as const, payload: input.measured }]),
      ]);
    return actionId;
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    const email = "reports@example.com";
    actor = { email, id: await createUser(database.db, { user: { email, name: "R", role: "admin" }, actor: "t" }) };
    mine = `${database.prefix}_mine`;
    other = `${database.prefix}_other`;
    await createClient(database.db, { client: { slug: mine, name: "Mine" }, actor: "t" });
    await createClient(database.db, { client: { slug: other, name: "Other" }, actor: "t" });
  }, 60_000);

  afterAll(() => database.close());

  it("keeps one report per client and month, edits it and deletes it", async () => {
    const { db } = database;
    const key = { clientId: mine, month: "2026-11" };
    const create = () => createClientReport(db, { ...key, actor, summary: "First", snapshot });
    expect(await create()).toBe("created");
    expect(await create()).toBe("exists");
    expect(await clientReport(db, { ...key, clientId: other })).toBeNull();

    const hidden = ["4b8f0a3e-6c0c-4f57-9d0a-0d5a3c1f7a11"];
    const edit = { kind: "save", summary: "Second", hidden } as const;
    expect(await changeClientReport(db, { ...key, clientId: other, actor, edit })).toBe("unknown");
    expect(await changeClientReport(db, { ...key, actor, edit })).toBe("saved");
    expect(await clientReport(db, key)).toMatchObject({ summary: "Second", hidden, snapshot, changedBy: "R" });

    const later = { ...snapshot, takenOn: "2026-12-05" };
    const refresh = { kind: "refresh", snapshot: later, summary: "Second", seenSummary: "Second" } as const;
    const stale = { ...refresh, summary: "First", seenSummary: "First" };
    expect(await changeClientReport(db, { ...key, actor, edit: stale })).toBe("changed");
    expect(await changeClientReport(db, { ...key, month: "2026-01", actor, edit: stale })).toBe("unknown");
    expect(await changeClientReport(db, { ...key, actor, edit: refresh })).toBe("saved");
    expect(await clientReport(db, key)).toMatchObject({ hidden, takenOn: "2026-12-05" });
    expect(await clientReportRows(db, mine)).toMatchObject([{ month: "2026-11", takenOn: "2026-12-05" }]);

    expect(await changeClientReport(db, { ...key, actor, edit: { kind: "remove" } })).toBe("saved");
    expect(await clientReportRows(db, mine)).toEqual([]);
    const audit = await db
      .select()
      .from(auditLog)
      .where(eq(auditLog.target, `client:${mine}`));
    expect(audit.map((row) => row.verb).filter((verb) => verb.startsWith("client_report."))).toEqual([
      "client_report.create",
      "client_report.save",
      "client_report.refresh",
      "client_report.remove",
    ]);
  });

  it("lists the work finished in the month in the client's time zone, and what is still open", async () => {
    const { db } = database;
    const measured = { outcome: "improved", metric: "roas", change_pct: 12 };
    const inside = await executed("Applied on 1 Nov in India", { at: "2026-10-31T19:00:00Z", measured });
    await executed("Applied on 1 Dec in India", { at: "2026-11-30T19:00:00Z" });
    const add = (item: NewPlanItem) => addPlanItem(db, { clientId: mine, actor, item });
    await add(work("Sale", "2026-10-31", "2026-11-20"));
    await add(work("Late sale", "2026-11-20", "2026-12-02"));
    await add(work("Photo shoot", "2026-12-20"));

    await add({ kind: "action", actionId: inside, why: null, metric: null, dueOn: "2026-12-10" });

    const finished = await finishedWork(db, { clientId: mine, timeZone: TZ, month: "2026-11" });
    expect(finished).toMatchObject([
      { id: inside, on: "2026-11-01", result: { kind: "measured", payload: measured } },
      { title: "Sale", on: "2026-11-20", result: { kind: "written", text: "Went well." } },
    ]);
    expect(await plannedWork(db, mine)).toMatchObject([{ title: "Photo shoot", on: "2026-12-20" }]);
    expect(await finishedWork(db, { clientId: other, timeZone: TZ, month: "2026-11" })).toEqual([]);
  });

  it("keeps one agency profile and its logo until a new one or none is chosen", async () => {
    const { db } = database;
    const save = (logo: Parameters<typeof saveAgency>[1]["logo"]) =>
      saveAgency(db, { actor: "t", name: "Agency", contact: "", logo });
    const logo = { type: "image/png", bytes: Buffer.from([1, 2, 3]) } as const;
    expect(await agencyDetails(db)).toBeNull();
    await save(logo);
    await save("keep");
    expect(await agencyDetails(db)).toEqual({ name: "Agency", contact: "", logo });
    await save(null);
    expect(await agencyDetails(db)).toEqual({ name: "Agency", contact: "", logo: null });
  });
});

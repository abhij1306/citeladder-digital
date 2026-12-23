import { LIMITS } from "@citeladder/core";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  addAlertRecipient,
  alertBoard,
  changeAlertRecipient,
  queueTestMessage,
  removeAlertRecipient,
  setAlertRule,
  type RecipientRef,
} from "./alert-board.ts";
import { createClient } from "./clients.ts";
import { alertRecipients, alerts, teamMessages } from "./alert-schema.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-04T06:30:20Z");
const MESSAGE = { title: "Test", lines: ["This is a test."], path: "/alerts" };

describe.skipIf(adminUrl === undefined)("alerts board", () => {
  let database: TestDatabase;
  let mine: string;
  let other: string;

  const add = async (address: string): Promise<RecipientRef> => {
    const added = await addAlertRecipient(database.db, mine, {
      channel: "email",
      address,
      alerts: true,
      dailySummary: false,
    });
    if (added.kind !== "created") throw new Error(`not added: ${added.kind}`);
    return { clientId: mine, id: added.id };
  };

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    mine = `${database.prefix}_mine`;
    other = `${database.prefix}_other`;
    for (const slug of [mine, other]) {
      await createClient(database.db, { client: { slug, name: slug }, actor: "test" });
    }
  });

  beforeEach(async () => {
    await database.db.delete(alertRecipients);
  });

  afterAll(async () => {
    await database.close();
  });

  it("shows one client's alerts newest first, with defaults for rules nobody changed", async () => {
    const alert = { rule: "spend_spike" as const, subject: "ads", detail: "Detail.", path: "/campaigns" };
    await database.db.insert(alerts).values([
      { ...alert, clientId: mine, title: "Older", createdAt: new Date("2026-12-01T00:00:00Z") },
      { ...alert, clientId: mine, title: "Newer", createdAt: new Date("2026-12-02T00:00:00Z") },
      { ...alert, clientId: other, title: "Someone else's" },
    ]);
    await setAlertRule(database.db, { clientId: mine, rule: "spend_spike", enabled: false, threshold: 80 });
    await setAlertRule(database.db, { clientId: mine, rule: "spend_spike", enabled: true, threshold: 90 });
    const board = await alertBoard(database.db, mine);
    expect(board.recent.map((row) => row.title)).toEqual(["Newer", "Older"]);
    expect(board.settings.spend_spike).toEqual({ enabled: true, threshold: 90 });
    expect(board.settings.revenue_drop).toEqual({ enabled: true, threshold: 40 });
  });

  it("adds a person once and stops at the limit", async () => {
    await add("a@example.com");
    const again = { channel: "email", address: "a@example.com", alerts: true, dailySummary: true } as const;
    expect(await addAlertRecipient(database.db, mine, again)).toEqual({ kind: "exists" });
    for (let index = 1; index < LIMITS.alertRecipients; index += 1) await add(`p${index}@example.com`);
    expect(await addAlertRecipient(database.db, mine, { ...again, address: "z@example.com" })).toEqual({
      kind: "full",
    });
  });

  it("changes and removes only this client's people, and their messages go with them", async () => {
    const ref = await add("a@example.com");
    const change = { alerts: false, dailySummary: true };
    expect(await changeAlertRecipient(database.db, { ...ref, clientId: other }, change)).toBe(false);
    expect(await changeAlertRecipient(database.db, ref, change)).toBe(true);
    await queueTestMessage(database.db, ref, { message: MESSAGE, now: NOW });
    const [row] = (await alertBoard(database.db, mine)).recipients;
    expect(row).toMatchObject({ ...change, last: { kind: "test", state: "queued" } });
    expect(await removeAlertRecipient(database.db, { ...ref, clientId: other })).toBe(false);
    expect(await removeAlertRecipient(database.db, ref)).toBe(true);
    expect(await database.db.$count(teamMessages, eq(teamMessages.recipientId, ref.id))).toBe(0);
  });

  it("queues one test a minute, for this client's people only", async () => {
    const ref = await add("a@example.com");
    const test = { message: MESSAGE, now: NOW };
    expect(await queueTestMessage(database.db, { ...ref, clientId: other }, test)).toBe("not_found");
    expect(await queueTestMessage(database.db, ref, test)).toBe("queued");
    expect(await queueTestMessage(database.db, ref, test)).toBe("sent_just_now");
    const later = new Date(NOW.getTime() + 60_000);
    expect(await queueTestMessage(database.db, ref, { ...test, now: later })).toBe("queued");
  });
});

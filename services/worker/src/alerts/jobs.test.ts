import { alertSchema, recordSend, schema } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDemoClient, demoDeps, seedOnce, type DemoClient } from "../test-support.ts";
import { evaluateClientAlerts, sendDailySummary, sendTeamMessages } from "./jobs.ts";
import type { Outbound, TeamSender } from "./senders.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-01T05:00:00Z");
const { alertRecipients, alerts, alertRules, teamMessages } = alertSchema;
const { connections } = schema;

describe.skipIf(adminUrl === undefined)("alert and summary jobs", () => {
  let demo: DemoClient;
  let sent: Outbound[];

  const accept: TeamSender = (outbound) => {
    sent.push(outbound);
    return Promise.resolve({ kind: "sent" });
  };
  const deps = (over: { readonly email?: TeamSender | null; readonly now?: Date } = {}) => ({
    ...demoDeps(demo),
    now: () => over.now ?? NOW,
    team: {
      senders: { email: over.email === undefined ? accept : over.email, whatsapp: null },
      consoleUrl: "https://console.example.com",
    },
  });
  const addRecipient = (over: {
    readonly address: string;
    readonly alerts?: boolean;
    readonly dailySummary?: boolean;
  }) =>
    demo.database.db
      .insert(alertRecipients)
      .values({ clientId: demo.clientId, channel: "email", alerts: true, dailySummary: true, ...over });
  const messages = () =>
    demo.database.db
      .select({ state: teamMessages.state, attempts: teamMessages.attempts, error: teamMessages.error })
      .from(teamMessages);

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await seedOnce(demo, ["ingest_shopify", "ingest_ads", "pull_engines"]);
  }, 180_000);

  beforeEach(async () => {
    sent = [];
    const { db } = demo.database;
    await db.delete(alertRecipients);
    await db.delete(alerts);
    await db.delete(alertRules);
    await db.delete(connections);
    await db.insert(connections).values({
      clientId: demo.clientId,
      kind: "meta_ads",
      method: "airbyte",
      externalRef: "act_1",
      state: "attention",
      lastError: "Token expired",
    });
  });

  afterAll(async () => {
    await demo.database.close();
  });

  it("raises a problem once, sends one message to each recipient of alerts, and repeats after three days", async () => {
    await addRecipient({ address: "a@example.com" });
    await addRecipient({ address: "summary-only@example.com", alerts: false });
    const first = await evaluateClientAlerts(deps(), demo.clientId);
    expect(first).toMatchObject({ queued: 1, sent: 1, failed: 0 });
    expect(sent.map((outbound) => outbound.address)).toEqual(["a@example.com"]);
    expect(sent[0]?.message.lines).toContain("Meta Ads needs attention. Token expired");
    const again = await evaluateClientAlerts(deps({ now: new Date("2026-12-01T06:00:00Z") }), demo.clientId);
    expect(again).toMatchObject({ raised: 0, sent: 0 });
    const later = await evaluateClientAlerts(deps({ now: new Date("2026-12-04T06:00:00Z") }), demo.clientId);
    expect(later.raised).toBeGreaterThanOrEqual(1);
  });

  it("keeps the alert for the Console and sends nothing when nobody is listed", async () => {
    const round = await evaluateClientAlerts(deps(), demo.clientId);
    expect(round.raised).toBeGreaterThanOrEqual(1);
    expect(round).toMatchObject({ queued: 0, sent: 0 });
    expect(await demo.database.db.$count(alerts)).toBe(round.raised);
    expect(await messages()).toEqual([]);
  });

  it("does not raise twice when two rounds run at once", async () => {
    await addRecipient({ address: "a@example.com" });
    const rounds = await Promise.all([1, 2].map(() => evaluateClientAlerts(deps(), demo.clientId)));
    expect(rounds.filter((round) => round.raised > 0)).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("sends the daily summary once a day with yesterday's figures", async () => {
    await addRecipient({ address: "a@example.com", alerts: false });
    expect(await sendDailySummary(deps(), demo.clientId)).toMatchObject({ queued: 1, sent: 1 });
    expect(await sendDailySummary(deps(), demo.clientId)).toMatchObject({ queued: 0, sent: 0 });
    expect(sent[0]?.url).toBe(`https://console.example.com/c/${demo.clientId}`);
    expect(sent[0]?.message.lines[0]).toMatch(/^Shopify: ₹.* orders? loaded so far, 14-day average ₹/);
    expect(sent[0]?.message.lines[1]).toMatch(/^Ads: ₹.* spent on Meta and Google/);
  });

  it("tries a passing failure three times, then stops and says why", async () => {
    await addRecipient({ address: "a@example.com" });
    const busy: TeamSender = () => Promise.resolve({ kind: "retry", reason: "Mailbox busy" });
    await evaluateClientAlerts(deps({ email: busy }), demo.clientId);
    expect(await messages()).toEqual([{ state: "queued", attempts: 1, error: "Mailbox busy" }]);
    expect(await sendTeamMessages(deps({ email: busy }), demo.clientId)).toMatchObject({ failed: 0, waiting: 1 });
    expect(await sendTeamMessages(deps({ email: busy }), demo.clientId)).toMatchObject({ failed: 1, waiting: 0 });
    expect(await messages()).toEqual([{ state: "failed", attempts: 3, error: "Mailbox busy" }]);
    expect(await sendTeamMessages(deps(), demo.clientId)).toMatchObject({ sent: 0 });
  });

  it("drops a waiting alert once the person switches alerts off, but still sends a test", async () => {
    await addRecipient({ address: "a@example.com" });
    const { db } = demo.database;
    const busy: TeamSender = () => Promise.resolve({ kind: "retry", reason: "Mailbox busy" });
    await evaluateClientAlerts(deps({ email: busy }), demo.clientId);
    const [person] = await db.update(alertRecipients).set({ alerts: false }).returning();
    if (person === undefined) throw new Error("no recipient");
    const message = { title: "Test", lines: ["This is a test."], path: "/alerts" };
    await db
      .insert(teamMessages)
      .values({ clientId: demo.clientId, recipientId: person.id, kind: "test", ref: "now", message });
    expect(await sendTeamMessages(deps(), demo.clientId)).toEqual({ sent: 1, failed: 1, waiting: 0 });
    expect(sent.map((outbound) => outbound.message.title)).toEqual(["Test"]);
    const [dropped] = await db.select().from(teamMessages).where(eq(teamMessages.kind, "alert"));
    expect(dropped).toMatchObject({ state: "failed", error: "Switched off before it was sent." });
  });

  it("never sends again when a send was cut off or its result is unknown", async () => {
    await addRecipient({ address: "a@example.com" });
    const lost: TeamSender = () => Promise.resolve({ kind: "unknown", reason: "socket closed" });
    await evaluateClientAlerts(deps({ email: lost }), demo.clientId);
    expect((await messages())[0]).toMatchObject({ state: "failed" });
    await demo.database.db.update(teamMessages).set({ state: "sending", updatedAt: NOW });
    const later = await sendTeamMessages(deps({ now: new Date("2026-12-01T05:20:00Z") }), demo.clientId);
    expect(later).toMatchObject({ sent: 0, failed: 1 });
    expect((await messages())[0]?.error).toContain("may or may not have arrived");
    expect(sent).toEqual([]);
  });

  it("says when a channel is not set up on the server", async () => {
    await addRecipient({ address: "a@example.com" });
    await evaluateClientAlerts(deps({ email: null }), demo.clientId);
    expect(await messages()).toEqual([{ state: "failed", attempts: 1, error: "Email is not set up on this server." }]);
  });

  it("raises a sixth new Action in the next round, and never the first five again", async () => {
    const { db } = demo.database;
    await db.insert(schema.actions).values(
      Array.from({ length: 6 }, (_, index) => ({
        clientId: demo.clientId,
        checkKey: "revenue_truth" as const,
        title: `Finding ${index}`,
        priority: "high" as const,
        impactKind: "revenue" as const,
        confidence: "high" as const,
        finding: "Meta claims more than it sold.",
        evidence: [],
        reasoning: [],
        proposal: { kind: "manual" },
        measurement: {},
        fingerprint: `alert-cap-${index}`,
        createdAt: new Date("2026-12-01T04:00:00Z"),
      })),
    );
    const raised = () => db.$count(alerts, eq(alerts.rule, "high_priority_action"));
    await evaluateClientAlerts(deps(), demo.clientId);
    expect(await raised()).toBe(5);
    await evaluateClientAlerts(deps({ now: new Date("2026-12-01T06:00:00Z") }), demo.clientId);
    expect(await raised()).toBe(6);
  });

  it("records a send only for the client it belongs to", async () => {
    await addRecipient({ address: "a@example.com" });
    await evaluateClientAlerts(deps(), demo.clientId);
    const { db } = demo.database;
    const [row] = await db.update(teamMessages).set({ state: "sending" }).returning();
    if (row === undefined) throw new Error("no message queued");
    const claimed = {
      id: row.id,
      channel: "email" as const,
      address: "a@example.com",
      message: row.message,
      attempts: 1,
    };
    await recordSend(db, { clientId: "another_client", claimed, outcome: { kind: "sent" }, now: NOW });
    expect((await messages())[0]?.state).toBe("sending");
    await recordSend(db, { clientId: demo.clientId, claimed, outcome: { kind: "sent" }, now: NOW });
    expect((await messages())[0]?.state).toBe("sent");
  });

  it("raises nothing for a switched-off rule", async () => {
    const { db } = demo.database;
    await db.insert(alertRules).values({ clientId: demo.clientId, rule: "connection_down", enabled: false });
    await evaluateClientAlerts(deps(), demo.clientId);
    expect(await db.$count(alerts, eq(alerts.rule, "connection_down"))).toBe(0);
  });
});

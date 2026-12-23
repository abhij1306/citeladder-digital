import { CHECKS_FOR } from "@citeladder/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createClient } from "./clients.ts";
import { actions, agentRuns } from "./schema.ts";
import { addConnection, agentBoard, clientConnections, enabledChecks, setCheckEnabled } from "./settings-board.ts";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "./test-database.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-04T06:30:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

describe.skipIf(adminUrl === undefined)("connections and agents board", () => {
  let database: TestDatabase;
  let mine: string;
  let other: string;

  const action = (input: {
    clientId: string;
    status: (typeof actions.$inferInsert)["status"];
    at: Date;
    n: number;
  }) => ({
    clientId: input.clientId,
    checkKey: "revenue_truth" as const,
    title: `Finding ${input.n}`,
    priority: "high" as const,
    impactKind: "revenue" as const,
    confidence: "high" as const,
    finding: "Meta claims more than it sold.",
    evidence: [],
    reasoning: [],
    proposal: { kind: "manual" },
    measurement: {},
    fingerprint: `fp-${input.n}`,
    status: input.status,
    createdAt: input.at,
  });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    mine = `${database.prefix}_mine`;
    other = `${database.prefix}_other`;
    await createClient(database.db, { client: { slug: mine, name: "Mine" }, actor: "test" });
    await createClient(database.db, { client: { slug: other, name: "Other" }, actor: "test" });
    await database.db.insert(agentRuns).values([
      {
        clientId: mine,
        checkKey: "revenue_truth",
        startedAt: daysAgo(40),
        finishedAt: daysAgo(40),
        status: "ok",
        costUsdMicros: 900_000,
      },
      {
        clientId: mine,
        checkKey: "revenue_truth",
        startedAt: daysAgo(2),
        finishedAt: daysAgo(2),
        status: "ok",
        costUsdMicros: 420_000,
      },
      { clientId: mine, checkKey: "revenue_truth", startedAt: new Date(NOW.getTime() - 60_000), status: "running" },
      {
        clientId: mine,
        checkKey: "budget_anomalies",
        startedAt: new Date(NOW.getTime() - 3_600_000),
        finishedAt: NOW,
        status: "failed",
        costUsdMicros: 30_000,
      },
      {
        clientId: other,
        checkKey: "creative_fatigue",
        startedAt: daysAgo(1),
        finishedAt: daysAgo(1),
        status: "ok",
        costUsdMicros: 5_000_000,
      },
    ]);
    await database.db
      .insert(actions)
      .values([
        action({ clientId: mine, status: "verified", at: daysAgo(3), n: 1 }),
        action({ clientId: mine, status: "approved", at: daysAgo(5), n: 2 }),
        action({ clientId: mine, status: "declined", at: daysAgo(6), n: 3 }),
        action({ clientId: mine, status: "to_review", at: daysAgo(1), n: 4 }),
        action({ clientId: mine, status: "verified", at: daysAgo(45), n: 5 }),
        action({ clientId: other, status: "approved", at: daysAgo(1), n: 6 }),
      ]);
  });

  afterAll(async () => {
    await database.close();
  });

  it("counts Actions, acceptance and cost per check over the window, for this client only", async () => {
    const board = await agentBoard(database.db, {
      clientId: mine,
      since: daysAgo(30),
      todayFrom: new Date("2026-12-03T18:30:00Z"),
    });
    expect(board.agents).toHaveLength(CHECKS_FOR.ecommerce.length);
    const revenue = board.agents.find((row) => row.checkKey === "revenue_truth");
    expect(revenue).toMatchObject({ enabled: true, scheduleCron: "0 6 * * 1", actions: 4, accepted: 2 });
    expect(revenue?.costUsdMicros).toBe(420_000);
    expect(revenue?.lastRun?.status).toBe("running");
    expect(board.agents.find((row) => row.checkKey === "budget_anomalies")?.lastRun?.status).toBe("failed");
    const quiet = board.agents.find((row) => row.checkKey === "creative_fatigue");
    expect(quiet).toMatchObject({ lastRun: null, actions: 0, accepted: 0, costUsdMicros: 0 });
    expect(board.todayCostUsdMicros).toBe(30_000);
  });

  it("turns a check off and back on, and lists only enabled checks", async () => {
    expect(
      await setCheckEnabled(database.db, { clientId: mine, checkKey: "incrementality_plan", enabled: false }),
    ).toBe(true);
    expect(await enabledChecks(database.db, mine)).not.toContain("incrementality_plan");
    expect(await enabledChecks(database.db, other)).toContain("incrementality_plan");
    await setCheckEnabled(database.db, { clientId: mine, checkKey: "incrementality_plan", enabled: true });
    expect(await enabledChecks(database.db, mine)).toContain("incrementality_plan");
  });

  it("adds a connection once, switched off until its first sync", async () => {
    const input = {
      clientId: mine,
      kind: "shopify" as const,
      externalRef: "mine.myshopify.com",
      method: "airbyte",
      scopes: ["read"],
    };
    expect(await addConnection(database.db, input)).toBe("created");
    expect(await addConnection(database.db, input)).toBe("exists");
    const listed = await clientConnections(database.db, mine);
    expect(listed.rows).toEqual([expect.objectContaining({ kind: "shopify", state: "off", lastSyncAt: null })]);
    expect(listed.truncated).toBe(false);
    expect(await clientConnections(database.db, other)).toEqual({ rows: [], truncated: false });
  });
});

import { citeladderHttpFromEnv, visibilityRun } from "@citeladder/adapters/citeladder";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { createLogger, periodRange } from "@citeladder/core";
import { addConnection, createClient, homeData } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, type DemoClient } from "../test-support.ts";
import {
  CITELADDER_NOT_CONFIGURED,
  NO_CITELADDER_CONNECTION,
  mergeProjects,
  pullVisibility,
  type VisibilityReader,
} from "./visibility.ts";

const adminUrl = testDatabaseUrl();
const ORIGIN = "http://mocks.test";

function mockReader(): VisibilityReader {
  const app = createApp();
  const http = citeladderHttpFromEnv(
    { CITELADDER_API_BASE: `${ORIGIN}/citeladder`, CITELADDER_API_TOKEN: "test-token" },
    {
      fetch: async (url, init) => app.request(url, init),
      logger: createLogger("visibility-test", () => undefined),
      retry: NO_WAIT,
    },
  );
  if (http === null) throw new Error("not configured");
  return ({ projectId, week }) => visibilityRun({ http, projectId }, week);
}

describe("visibility rows from several projects", () => {
  it("averages the rates of one topic and week and keeps the strongest competitor", () => {
    const row = {
      topic: "throws",
      week: "2026-11-30",
      ownedCitationRate: 0.2,
      topCompetitor: null,
      competitorRate: null,
    };
    expect(
      mergeProjects([
        { ...row, mentionRate: 0.5, topCompetitor: "A", competitorRate: 0.3 },
        { ...row, mentionRate: 0.1, ownedCitationRate: 0.4, topCompetitor: "B", competitorRate: 0.5 },
        { ...row, topic: "rugs", mentionRate: 0.2 },
      ]),
    ).toEqual([
      { ...row, mentionRate: 0.3, ownedCitationRate: expect.closeTo(0.3), topCompetitor: "B", competitorRate: 0.4 },
      { ...row, topic: "rugs", mentionRate: 0.2 },
    ]);
  });
});

describe.skipIf(adminUrl === undefined)("pull_citeladder writer", () => {
  let demo: DemoClient;

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  });

  afterAll(() => demo.database.close());

  it("skips a client without a CiteLadder connection or without settings", async () => {
    const db = demo.database.db;
    expect(await pullVisibility({ db, citeladder: mockReader() }, demo.clientId)).toEqual({
      skipped: NO_CITELADDER_CONNECTION,
    });
    await addConnection(db, {
      clientId: demo.clientId,
      kind: "citeladder",
      externalRef: "demo_home_textiles",
      method: "mcp",
      scopes: ["read"],
    });
    expect(await pullVisibility({ db, citeladder: null }, demo.clientId)).toEqual({
      skipped: CITELADDER_NOT_CONFIGURED,
    });
  });

  it("writes the latest runs into visibility_weekly once and Home reads the mention rate", async () => {
    const db = demo.database.db;
    const deps = {
      ...demoDeps(demo),
      writers: { ...demoDeps(demo).writers, citeladder: mockReader() },
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    };
    const run = () =>
      runJob(deps, {
        name: "pull_citeladder",
        id: "pull_citeladder-test",
        payload: { clientId: demo.clientId },
        retried: false,
      });
    const sql = db.$client;
    await sql`
      insert into ${sql(`c_${demo.clientId}`)}.visibility_weekly (topic, week, mention_rate, owned_citation_rate)
      values ('dropped topic', '2026-11-30', 0.9, 0.9)`;
    const first = await run();
    expect(first).toEqual({
      projects: 1,
      projectsFailed: 0,
      weeks: 2,
      topics: expect.any(Number),
      topicsRemoved: 1,
      topicsTooLong: 0,
    });
    expect(await run()).toEqual({ ...first, topicsRemoved: 0 });
    const rows = await sql<{ week: string; topics: number; top: number }[]>`
      select week::text as week, count(*)::int as topics, max(mention_rate) as top
      from ${sql(`c_${demo.clientId}`)}.visibility_weekly group by week order by week`;
    expect(rows.map((row) => row.week)).toEqual(["2026-11-23", "2026-11-30"]);
    expect(rows.at(-1)?.top).toBe(0.5);
    const home = await homeData(db, {
      clientId: demo.clientId,
      timeZone: "Asia/Kolkata",
      period: periodRange({ kind: "month", month: "2026-11" }, "Asia/Kolkata"),
      previous: periodRange({ kind: "month", month: "2026-10" }, "Asia/Kolkata"),
    });
    expect(home.aiVisibility).toMatchObject({ kind: "week", week: "2026-11-30", topics: rows.at(-1)?.topics });
  });

  it("keeps the other projects when one project fails, and fails when every project does", async () => {
    const db = demo.database.db;
    await addConnection(db, {
      clientId: demo.clientId,
      kind: "citeladder",
      externalRef: "broken_project",
      method: "mcp",
      scopes: ["read"],
    });
    const good = mockReader();
    const flaky: VisibilityReader = (input) =>
      input.projectId === "broken_project" ? Promise.reject(new Error("503 from CiteLadder")) : good(input);
    await db.$client`
      insert into ${db.$client(`c_${demo.clientId}`)}.visibility_weekly (topic, week, mention_rate, owned_citation_rate)
      values ('kept while a project fails', '2026-11-30', 0.1, 0.1)`;
    expect(await pullVisibility({ db, citeladder: flaky }, demo.clientId)).toMatchObject({
      projects: 2,
      projectsFailed: 1,
      weeks: 2,
      topicsRemoved: 0,
    });
    const down: VisibilityReader = () => Promise.reject(new Error("503 from CiteLadder"));
    await expect(pullVisibility({ db, citeladder: down }, demo.clientId)).rejects.toThrow("503 from CiteLadder");
  });

  it("never writes another client's warehouse", async () => {
    const db = demo.database.db;
    const otherId = `${demo.database.prefix}_vis_other`;
    await createClient(db, { client: { slug: otherId, name: "Other" }, actor: "test" });
    expect(await pullVisibility({ db, citeladder: mockReader() }, otherId)).toEqual({
      skipped: NO_CITELADDER_CONNECTION,
    });
    const sql = db.$client;
    const [row] = await sql<
      { rows: number }[]
    >`select count(*)::int as rows from ${sql(`c_${otherId}`)}.visibility_weekly`;
    expect(row?.rows).toBe(0);
  });
});

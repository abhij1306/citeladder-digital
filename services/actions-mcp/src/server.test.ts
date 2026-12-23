import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CheckKey } from "@citeladder/core";
import { createClient, schema } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import type { RunContext } from "@citeladder/mcp-host";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createActionsServer, loadMeasurementQueryIds } from "./server.ts";

const adminUrl = testDatabaseUrl();

type Result = {
  readonly isError?: boolean | undefined;
  readonly structuredContent?: Record<string, unknown> | undefined;
};

describe.skipIf(adminUrl === undefined)("actions-mcp rules", () => {
  let database: TestDatabase;
  let folder: string;
  let slug: string;
  let other: string;
  let queryIds: ReadonlySet<string>;

  async function newRun(clientId: string, checkKey: CheckKey = "revenue_truth"): Promise<RunContext> {
    const [row] = await database.db
      .insert(schema.agentRuns)
      .values({ clientId, checkKey })
      .returning({ id: schema.agentRuns.id });
    return { clientId, runId: row?.id ?? "", expiresAt: Math.floor(Date.now() / 1000) + 600 };
  }

  async function connected(run: RunContext): Promise<Client> {
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createActionsServer({ db: database.db, queryIds }, run).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    return client;
  }

  async function create(run: RunContext, action: Record<string, unknown>): Promise<Result> {
    const client = await connected(run);
    const result = await client.callTool({ name: "actions.create", arguments: action });
    await client.close();
    return {
      isError: result.isError,
      structuredContent: result.structuredContent as Record<string, unknown> | undefined,
    };
  }

  function rules(result: Result): readonly string[] {
    const rejections = result.structuredContent?.["rejections"];
    return Array.isArray(rejections) ? rejections.map((item: { rule: string }) => item.rule) : [];
  }

  function reasons(result: Result): string {
    return JSON.stringify(result.structuredContent?.["rejections"] ?? []);
  }

  function action(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
      client_id: slug,
      check: "revenue_truth",
      title: "Move ₹15,000 from Meta prospecting to Google Shopping",
      priority: "high",
      est_impact_paise_month: 3_800_000,
      impact_kind: "revenue",
      confidence: "medium",
      finding: "Meta claims 58 orders; 41 match Shopify. Shopping loses 34% of impressions to budget.",
      reasoning: ["17 claimed orders have no Shopify match within 7 days"],
      evidence: [
        {
          source: "sql",
          query: "select campaign, claimed, matched from v_revenue_truth('2026-11-01', '2026-12-01')",
          rows: 1,
          snapshot: [{ campaign: "meta:123", claimed: 58, matched: 41 }],
        },
        { source: "google_ads", call: "impression_share", result: { lost_budget: 0.34 } },
      ],
      proposal: {
        type: "budget_shift",
        executor: "manual_google",
        from: "meta:123",
        to: "google:456",
        amount_paise_month: 1_500_000,
      },
      measurement: { window_days: 14, metric: "matched_revenue", query_id: "matched_rev_by_campaign", params: {} },
      fingerprint: `revenue_truth:budget_shift:${Math.random().toString(36).slice(2)}`,
      ...overrides,
    };
  }

  async function declineEarlier(fingerprint: string, daysAgo: number): Promise<void> {
    const [row] = await database.db
      .insert(schema.actions)
      .values({
        clientId: slug,
        checkKey: "revenue_truth",
        title: "Earlier",
        priority: "high",
        estImpactPaiseMonth: null,
        impactKind: "revenue",
        confidence: "medium",
        finding: "Earlier",
        evidence: action()["evidence"],
        reasoning: ["Earlier"],
        proposal: action()["proposal"],
        measurement: action()["measurement"],
        fingerprint,
        status: "declined",
      })
      .returning({ id: schema.actions.id });
    await database.db.insert(schema.actionEvents).values({
      clientId: slug,
      actionId: row?.id ?? "",
      type: "declined",
      actor: "system",
      payload: { reason: "Budget is locked this month" },
      at: sql`now() - make_interval(days => ${daysAgo})`,
    });
  }

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    slug = `${database.prefix}_a`;
    other = `${database.prefix}_b`;
    await createClient(database.db, { client: { slug, name: "Client A" }, actor: "test" });
    await createClient(database.db, { client: { slug: other, name: "Client B" }, actor: "test" });
    folder = await mkdtemp(join(tmpdir(), "measurement-queries-"));
    await writeFile(join(folder, "matched_rev_by_campaign.sql"), "select 1");
    await writeFile(join(folder, "README.md"), "not a query");
    queryIds = await loadMeasurementQueryIds(folder);
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
    await database.close();
  });

  it("loads measurement query ids from .sql file names and refuses a folder without any", async () => {
    expect([...queryIds]).toEqual(["matched_rev_by_campaign"]);
    await expect(loadMeasurementQueryIds(join(folder, "missing"))).rejects.toThrow(
      /no <query_id>.sql measurement queries/,
    );
  });

  it("stores a valid Action as to_review with a created event and counts it on the run", async () => {
    const run = await newRun(slug);
    const result = await create(
      run,
      action({ finding: "Meta claims 58 orders; 41 match Shopify. Shopping loses 34 % of impressions to budget." }),
    );
    expect(result.isError).toBeFalsy();
    expect(result.structuredContent).toMatchObject({ accepted: true, remaining_in_run: 4 });
    const id = String(result.structuredContent?.["action_id"]);
    const [stored] = await database.db.select().from(schema.actions).where(eq(schema.actions.id, id));
    expect(stored).toMatchObject({ status: "to_review", runId: run.runId, clientId: slug });
    expect(stored?.finding).toBe(
      "Meta claims 58 orders; 41 match Shopify. Shopping loses 34% of impressions to budget.",
    );
    const events = await database.db.select().from(schema.actionEvents).where(eq(schema.actionEvents.actionId, id));
    expect(events.map((event) => event.type)).toEqual(["created"]);
    const [counted] = await database.db
      .select({ raised: schema.agentRuns.actionsRaised })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.id, run.runId));
    expect(counted?.raised).toBe(1);
  });

  it("rule 1: rejects an invalid schema, another client's id or another check", async () => {
    const run = await newRun(slug);
    const invalid = await create(run, action({ title: "", proposal: { type: "budget_shift", executor: "listmonk" } }));
    expect(invalid.isError).toBe(true);
    expect(new Set(rules(invalid))).toEqual(new Set(["schema"]));
    expect(reasons(invalid)).toContain("title");
    expect(reasons(invalid)).toContain("proposal.executor");

    expect(rules(await create(run, action({ client_id: other })))).toEqual(["client_mismatch"]);
    expect(rules(await create(run, action({ check: "feed_audit" })))).toEqual(["check_mismatch"]);
    const launch = {
      type: "launch_ads",
      executor: "meta_mcp",
      draft_id: "0a5d1b8e-1111-4c55-8f3e-2a8d4f1c7e90",
      ad_sets: [
        {
          campaign: "meta:120000001001",
          ad_set: "meta:120000002001",
          name: null,
          items: ["0a5d1b8e-2222-4c55-8f3e-2a8d4f1c7e90"],
        },
      ],
    };
    expect(rules(await create(run, action({ proposal: launch })))).toEqual(["person_only"]);
  });

  it("rule 2: rejects numbers in title or finding that evidence does not hold", async () => {
    const run = await newRun(slug);
    const result = await create(
      run,
      action({ title: "Move ₹15,000 to Shopping for 22% more orders", finding: "Meta claims 61 orders." }),
    );
    expect(rules(result)).toEqual(["evidence_numbers", "evidence_numbers"]);
    expect(reasons(result)).toContain('title says \\"22%\\"');
    expect(reasons(result)).toContain('finding says \\"61\\"');

    const fromProposal = await create(run, action({ finding: "Moving ₹15,000 recovers the lost share." }));
    expect(rules(fromProposal)).toEqual(["evidence_numbers"]);
  });

  it("rule 3: allows at most 5 Actions per run", async () => {
    const run = await newRun(slug);
    const results = await [1, 2, 3, 4, 5, 6].reduce<Promise<Result[]>>(
      async (previous) => [...(await previous), await create(run, action())],
      Promise.resolve([]),
    );
    expect(results.slice(0, 5).every((result) => !result.isError)).toBe(true);
    expect(rules(results[5] ?? {})).toEqual(["run_cap"]);
  });

  it("rule 4: rejects an open duplicate and a recent decline unless evidence moved 20%", async () => {
    const run = await newRun(slug);
    const first = action();
    expect((await create(run, first)).isError).toBeFalsy();
    expect(rules(await create(run, { ...first }))).toEqual(["duplicate_open"]);

    await declineEarlier("revenue_truth:declined:recent", 3);
    const recent = await create(run, action({ fingerprint: "revenue_truth:declined:recent" }));
    expect(rules(recent)).toEqual(["recently_declined"]);
    expect(reasons(recent)).toContain("Budget is locked this month");

    const moved = action({
      fingerprint: "revenue_truth:declined:recent",
      finding: "Meta claims 80 orders; 41 match Shopify.",
      evidence: [
        {
          source: "sql",
          query: "select campaign, claimed, matched from v_revenue_truth('2026-11-01', '2026-12-01')",
          rows: 1,
          snapshot: [{ campaign: "meta:123", claimed: 80, matched: 41 }],
        },
        { source: "google_ads", call: "impression_share", result: { lost_budget: 0.34 } },
      ],
    });
    expect((await create(run, moved)).isError).toBeFalsy();

    await declineEarlier("revenue_truth:declined:old", 20);
    expect((await create(run, action({ fingerprint: "revenue_truth:declined:old" }))).isError).toBeFalsy();
  });

  it("rule 5: rejects a measurement query that is not installed", async () => {
    const run = await newRun(slug);
    const result = await create(
      run,
      action({ measurement: { window_days: 14, metric: "matched_revenue", query_id: "made_up", params: {} } }),
    );
    expect(rules(result)).toEqual(["unknown_query_id"]);
    expect(reasons(result)).toContain("matched_rev_by_campaign");
  });

  it("rule 6: refuses writes once the run is budget_stopped or finished", async () => {
    const stopped = await newRun(slug);
    await database.db
      .update(schema.agentRuns)
      .set({ status: "budget_stopped", finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, stopped.runId));
    expect(rules(await create(stopped, action()))).toEqual(["run_budget_stopped"]);

    const finished = await newRun(slug);
    await database.db
      .update(schema.agentRuns)
      .set({ status: "ok", finishedAt: new Date() })
      .where(eq(schema.agentRuns.id, finished.runId));
    expect(rules(await create(finished, action()))).toEqual(["run_closed"]);
  });

  it("never writes into another client's run", async () => {
    const theirs = await newRun(other);
    const result = await create({ ...theirs, clientId: slug }, action());
    expect(rules(result)).toEqual(["run_closed"]);
    const written = await database.db
      .select()
      .from(schema.actions)
      .where(and(eq(schema.actions.clientId, other)));
    expect(written).toEqual([]);
  });

  it("lists only this client's open Actions, optionally for one check", async () => {
    const run = await newRun(slug);
    const fingerprint = "revenue_truth:listed";
    await create(run, action({ fingerprint }));
    await create(await newRun(other), action({ client_id: other, fingerprint: "revenue_truth:theirs" }));

    const client = await connected(run);
    const all = await client.callTool({ name: "actions.list_open", arguments: {} });
    const feed = await client.callTool({ name: "actions.list_open", arguments: { check: "feed_audit" } });
    await client.close();

    const fingerprints = (all.structuredContent as { open: { fingerprint: string }[] }).open.map(
      (row) => row.fingerprint,
    );
    expect(fingerprints).toContain(fingerprint);
    expect(fingerprints).not.toContain("revenue_truth:theirs");
    expect(feed.structuredContent).toEqual({ open: [], count: 0 });
  });

  it("reports every create outcome, accepted or rejected, to an observer such as the eval harness", async () => {
    const run = await newRun(slug);
    const seen: { runId: string; accepted: boolean }[] = [];
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    await createActionsServer(
      {
        db: database.db,
        queryIds,
        onCreate: (observed, outcome) => seen.push({ runId: observed.runId, accepted: outcome.accepted }),
      },
      run,
    ).connect(serverSide);
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(clientSide);
    await client.callTool({ name: "actions.create", arguments: action({ fingerprint: "revenue_truth:observed" }) });
    await client.callTool({ name: "actions.create", arguments: action({ title: "Move ₹99,999 somewhere" }) });
    await client.close();
    expect(seen).toEqual([
      { runId: run.runId, accepted: true },
      { runId: run.runId, accepted: false },
    ]);
  });
});

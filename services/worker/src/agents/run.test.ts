import type { AddressInfo } from "node:net";
import { createActionsServer, loadMeasurementQueryIds } from "@citeladder/actions-mcp";
import { createFakeRuntime, type AgentRuntime, type RunCheckInput } from "@citeladder/agent-runtime";
import { catalogFakeScripts, DEMO_FINGERPRINTS, loadCatalog, MEASUREMENT_QUERIES_DIR } from "@citeladder/agents";
import { CHECKS_FOR, createLogger, DEFAULT_INR_PER_USD } from "@citeladder/core";
import { schema } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { listenMcp } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { createWarehouse, createWarehouseServer } from "@citeladder/warehouse-mcp";
import { serve, type ServerType } from "@hono/node-server";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, inlineDeps, runInline, TEST_NOW, type DemoClient } from "../test-support.ts";
import type { AgentDeps } from "./run.ts";

const adminUrl = testDatabaseUrl();
const SECRET = "test-only-mcp-run-token-secret-0123456789";
const HOST = "127.0.0.1";
const WAIT_MS = 180_000;

function origin(server: ServerType): string {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("not listening");
  return `http://${HOST}:${(address satisfies AddressInfo).port}`;
}

function close(server: ServerType): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

describe.skipIf(adminUrl === undefined)("agent runs in the worker", () => {
  let demo: DemoClient;
  let agents: AgentDeps;
  let servers: readonly ServerType[];
  let closeWarehouse: () => Promise<void>;
  const seen: RunCheckInput[] = [];
  const logger = createLogger("worker-test", () => undefined);

  const runs = () =>
    demo.database.db
      .select({
        checkKey: schema.agentRuns.checkKey,
        status: schema.agentRuns.status,
        raised: schema.agentRuns.actionsRaised,
        summary: schema.agentRuns.summary,
        error: schema.agentRuns.error,
      })
      .from(schema.agentRuns)
      .where(eq(schema.agentRuns.clientId, demo.clientId));

  const agentRun = (checkKey: string, id: string) =>
    runJob(inlineDeps(demoDeps(demo, agents)), {
      name: "agent_run",
      id,
      payload: { clientId: demo.clientId, checkKey },
      retried: false,
    });

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    const queryIds = await loadMeasurementQueryIds(MEASUREMENT_QUERIES_DIR);
    const warehouse = createWarehouse({ url: demo.database.url, logger });
    closeWarehouse = () => warehouse.close();
    const mocksApp = createApp();
    await mocksApp.request("/_admin/scenario/demo", { method: "POST" });
    const mocks = await new Promise<ServerType>((resolve) => {
      const server = serve({ fetch: mocksApp.fetch, port: 0, hostname: HOST }, () => resolve(server));
    });
    const [actions, warehouseServer] = await Promise.all([
      listenMcp({
        secret: SECRET,
        logger,
        port: 0,
        host: HOST,
        factory: (run) => createActionsServer({ db: demo.database.db, queryIds }, run),
      }),
      listenMcp({
        secret: SECRET,
        logger,
        port: 0,
        host: HOST,
        factory: (run) => createWarehouseServer(warehouse, run),
      }),
    ]);
    servers = [actions, warehouseServer, mocks];
    const catalog = await loadCatalog();
    const fake = createFakeRuntime({
      secret: SECRET,
      scripts: catalogFakeScripts(catalog, ({ clientId }) => clientId === demo.clientId),
    });
    const runtime: AgentRuntime = {
      kind: fake.kind,
      runCheck: (input) => {
        seen.push(input);
        return fake.runCheck(input);
      },
      runSkill: fake.runSkill,
      runWriter: fake.runWriter,
    };
    const mocksOrigin = origin(mocks);
    agents = {
      runtime,
      catalog,
      skills: new Map(),
      inrPerUsd: DEFAULT_INR_PER_USD,
      staleAfterMs: 60_000,
      toolUrls: {
        actions: `${origin(actions)}/mcp`,
        warehouse: `${origin(warehouseServer)}/mcp`,
        google_ads: `${mocksOrigin}/mcp/google-ads`,
        meta_ads: `${mocksOrigin}/mcp/meta-ads`,
        ga4: `${mocksOrigin}/mcp/ga4`,
        citeladder: `${mocksOrigin}/mcp/citeladder`,
      },
    };
  }, WAIT_MS);

  afterAll(async () => {
    await Promise.all(servers.map(close));
    await closeWarehouse();
    await demo.database.close();
  });

  it(
    "runs every check after the first refresh and leaves the 12 demo Actions to review",
    async () => {
      await runInline(demo, { names: ["ingest_shopify", "ingest_ads"], agents });
      const done = await runs();
      expect(done.map((run) => run.checkKey).toSorted()).toEqual(CHECKS_FOR.ecommerce.toSorted());
      expect(done.filter((run) => run.status !== "ok")).toEqual([]);
      const toReview = await demo.database.db
        .select({ fingerprint: schema.actions.fingerprint })
        .from(schema.actions)
        .where(and(eq(schema.actions.clientId, demo.clientId), eq(schema.actions.status, "to_review")));
      expect(toReview.map((row) => row.fingerprint).toSorted()).toEqual([...DEMO_FINGERPRINTS].toSorted());
      expect(done.reduce((sum, run) => sum + run.raised, 0)).toBe(12);
      expect(done.every((run) => run.raised > 0 === (run.summary !== null))).toBe(true);
      expect(new Set(seen.map((input) => input.context["as_of"]))).toEqual(new Set(["2026-12-01"]));
      expect(seen.every((input) => input.context["timezone"] === "Asia/Kolkata")).toBe(true);

      await runInline(demo, { names: ["match_orders"], agents });
      expect(await runs()).toHaveLength(done.length);
    },
    WAIT_MS,
  );

  it("gives the check its latest decline reasons and does not raise a declined Action again", async () => {
    const [declined] = await demo.database.db
      .update(schema.actions)
      .set({ status: "declined" })
      .where(and(eq(schema.actions.clientId, demo.clientId), eq(schema.actions.checkKey, "revenue_truth")))
      .returning({ id: schema.actions.id, title: schema.actions.title });
    if (declined === undefined) throw new Error("no revenue_truth Action to decline");
    await demo.database.db.insert(schema.actionEvents).values({
      clientId: demo.clientId,
      actionId: declined.id,
      type: "declined",
      actor: "test",
      payload: { reason: "Budget is locked this month", note: "revisit in January" },
    });
    seen.length = 0;
    await expect(agentRun("revenue_truth", "agent-run-declined")).resolves.toMatchObject({
      status: "ok",
      actionsRaised: 0,
    });
    const expected = `${declined.title}: Budget is locked this month (revisit in January)`;
    expect(seen[0]?.context["decline_reasons"]).toEqual([expected]);
    expect(seen[0]?.instructions).toContain(expected);
  });

  it("starts one run when two jobs for the same check arrive together", async () => {
    const results = await Promise.all([
      agentRun("lifecycle_gaps", "agent-run-a"),
      agentRun("lifecycle_gaps", "agent-run-b"),
    ]);
    expect(results.filter((result) => "skipped" in result)).toEqual([
      { skipped: "a run of this check is in progress" },
    ]);
  });

  it("passes a marketer's creative brief request to the creative fatigue run", async () => {
    seen.length = 0;
    await expect(
      runJob(inlineDeps(demoDeps(demo, agents)), {
        name: "agent_run",
        id: "agent-run-brief",
        payload: { clientId: demo.clientId, checkKey: "creative_fatigue", request: "creative_brief" },
        retried: false,
      }),
    ).resolves.toMatchObject({ status: "ok" });
    expect(seen.map((input) => [input.checkKey, input.context["request"]])).toEqual([
      ["creative_fatigue", "creative_brief"],
    ]);
  });

  it("records a budget stop, skips disabled checks and closes runs the worker abandoned", async () => {
    const check = and(eq(schema.checks.clientId, demo.clientId), eq(schema.checks.checkKey, "creative_fatigue"));
    await demo.database.db.update(schema.checks).set({ tokenBudget: 1 }).where(check);
    await expect(agentRun("creative_fatigue", "agent-run-budget")).resolves.toMatchObject({
      status: "budget_stopped",
    });

    await demo.database.db.update(schema.checks).set({ enabled: false }).where(check);
    await expect(agentRun("creative_fatigue", "agent-run-off")).resolves.toEqual({ skipped: "check disabled" });

    const stale = new Date(TEST_NOW.getTime() - 3_600_000);
    await demo.database.db
      .insert(schema.agentRuns)
      .values({ clientId: demo.clientId, checkKey: "feed_audit", startedAt: stale });
    await expect(agentRun("feed_audit", "agent-run-after-crash")).resolves.toMatchObject({ status: "ok" });
    const feed = (await runs()).filter((run) => run.checkKey === "feed_audit");
    expect(feed.map((run) => run.status).toSorted()).toEqual(["failed", "ok", "ok"]);
    expect(feed.find((run) => run.status === "failed")?.error).toContain("abandoned");

    await demo.database.db
      .insert(schema.agentRuns)
      .values({ clientId: demo.clientId, checkKey: "feed_audit", startedAt: TEST_NOW });
    await expect(agentRun("feed_audit", "agent-run-busy")).resolves.toEqual({
      skipped: "a run of this check is in progress",
    });
  });
});

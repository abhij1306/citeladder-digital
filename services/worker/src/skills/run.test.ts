import type { AddressInfo } from "node:net";
import { createActionsServer, loadMeasurementQueryIds } from "@citeladder/actions-mcp";
import { createFakeRuntime, type FakeSkillScriptSource } from "@citeladder/agent-runtime";
import { catalogSkillScripts, loadSkillCatalog, MEASUREMENT_QUERIES_DIR, skillRows } from "@citeladder/agents";
import { createLogger, DEFAULT_INR_PER_USD, skillReportSchema } from "@citeladder/core";
import { createClient, createUser, requestSkillRun, schema, skillBoard, syncSkills } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { listenMcp } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { createWarehouse, createWarehouseServer } from "@citeladder/warehouse-mcp";
import { serve, type ServerType } from "@hono/node-server";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentDeps } from "../agents/run.ts";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, inlineDeps, TEST_NOW, type DemoClient } from "../test-support.ts";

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

describe.skipIf(adminUrl === undefined)("skill runs in the worker", () => {
  let demo: DemoClient;
  let otherClient: string;
  let agents: AgentDeps;
  let servers: readonly ServerType[];
  let closeWarehouse: () => Promise<void>;
  let userId: string;
  let scripts: FakeSkillScriptSource = () => undefined;
  const logger = createLogger("worker-test", () => undefined);

  const request = (skillKey: string, clientId = demo.clientId) =>
    requestSkillRun(demo.database.db, {
      clientId,
      skillKey,
      inputs: { period_days: 30 },
      startedBy: { id: userId, email: "marketer@example.test" },
      timeZone: "Asia/Kolkata",
      now: TEST_NOW,
      inrPerUsd: DEFAULT_INR_PER_USD,
    });

  const runQueued = async (runId: string, clientId = demo.clientId) => {
    await runJob(inlineDeps(demoDeps(demo, agents)), {
      name: "skill_run",
      id: `skill_run--${runId}`,
      payload: { clientId, skillRunId: runId },
      retried: false,
    });
    const [row] = await demo.database.db.select().from(schema.skillRuns).where(eq(schema.skillRuns.id, runId));
    if (row === undefined) throw new Error("skill run missing");
    return row;
  };

  const queued = async (skillKey: string, clientId = demo.clientId) => {
    const outcome = await request(skillKey, clientId);
    if (outcome.kind !== "queued") throw new Error(`not queued: ${outcome.message}`);
    return outcome.runId;
  };

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    otherClient = `${demo.database.prefix}_other`;
    await createClient(demo.database.db, { client: { slug: otherClient, name: "Other Client" }, actor: "test" });
    userId = await createUser(demo.database.db, {
      user: { email: "marketer@example.test", name: "Asha Marketer", role: "marketer" },
      actor: "test",
    });
    const [queryIds, skills] = await Promise.all([
      loadMeasurementQueryIds(MEASUREMENT_QUERIES_DIR),
      loadSkillCatalog(),
    ]);
    await syncSkills(demo.database.db, skillRows(skills));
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
    scripts = catalogSkillScripts(skills, (clientId) => clientId === demo.clientId);
    const runtime = createFakeRuntime({
      secret: SECRET,
      scripts: () => undefined,
      skillScripts: (input) => scripts(input),
    });
    const mocksOrigin = origin(mocks);
    agents = {
      runtime,
      catalog: new Map(),
      skills,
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

  it("offers and runs only the skills whose check applies to the client's kind of business", async () => {
    const leadClient = `${demo.database.prefix}_leads`;
    await createClient(demo.database.db, {
      client: { slug: leadClient, name: "Lead Client", businessModel: "lead_gen" },
      actor: "test",
    });
    const scope = { timeZone: "Asia/Kolkata", now: new Date(), inrPerUsd: DEFAULT_INR_PER_USD };
    const board = async (clientId: string) =>
      (await skillBoard(demo.database.db, { ...scope, clientId })).skills.map((skill) => skill.skillKey).toSorted();
    expect(await board(leadClient)).toEqual(["keyword_audit", "search_term_waste"]);
    expect(await board(otherClient)).toHaveLength(7);
    expect(await request("campaign_post_mortem", leadClient)).toMatchObject({
      kind: "refused",
      reason: "not_for_client",
    });
  });

  it("runs Keyword audit on the demo client, stores its report and raises its Action under the skill run", async () => {
    const runId = await queued("keyword_audit");
    expect(await request("keyword_audit")).toMatchObject({ kind: "refused", reason: "running" });

    const run = await runQueued(runId);
    expect(run).toMatchObject({ status: "ok", error: null });
    const report = skillReportSchema.parse(run.report);
    expect(report.answer).toContain("Search: brand and bed covers returned 0.00×");
    expect(report.partial).toBe(false);
    expect(report.actions_raised.map((action) => action.fingerprint)).toEqual(["skill:add_negative:google:5000001002"]);
    expect(run.reportMd).toContain("# Keyword audit");

    const raised = await demo.database.db
      .select({ runId: schema.actions.runId, skillRunId: schema.actions.skillRunId, status: schema.actions.status })
      .from(schema.actions)
      .where(eq(schema.actions.clientId, demo.clientId));
    expect(raised).toEqual([{ runId: null, skillRunId: runId, status: "to_review" }]);
  });

  it("refuses a skill run once the client's daily skill spend reaches its cap, with the reason", async () => {
    await demo.database.db
      .update(schema.clients)
      .set({ skillDailyCapPaise: 9_000 })
      .where(eq(schema.clients.id, otherClient));
    const first = await queued("search_term_waste", otherClient);
    const reserved = await request("keyword_audit", otherClient);
    expect(reserved.kind === "refused" ? reserved.message : "").toContain("runs in progress may use up to ₹90");
    const run = await runQueued(first, otherClient);
    expect(run.status).toBe("ok");
    await demo.database.db
      .update(schema.skillRuns)
      .set({ costUsdMicros: 1_000_000 })
      .where(eq(schema.skillRuns.id, first));

    const refused = await request("keyword_audit", otherClient);
    expect(refused).toMatchObject({ kind: "refused", reason: "daily_cap" });
    expect(refused.kind === "refused" ? refused.message : "").toContain("₹90");

    await demo.database.db
      .update(schema.clients)
      .set({ skillDailyCapPaise: 9_001 })
      .where(eq(schema.clients.id, otherClient));
    const late = await queued("keyword_audit", otherClient);
    await demo.database.db
      .update(schema.clients)
      .set({ skillDailyCapPaise: 9_000 })
      .where(eq(schema.clients.id, otherClient));
    const stopped = await runQueued(late, otherClient);
    expect(stopped.status).toBe("failed");
    expect(stopped.error).toContain("daily cap");
  });

  it("cannot read another client's schema", async () => {
    scripts = () => ({
      calls: [
        {
          server: "warehouse",
          tool: "sql.query",
          arguments: { sql: `select count(*) from "c_${otherClient}".orders` },
        },
      ],
      actions: [],
      report: { answer: "Read.", findings: [], caveats: [] },
    });
    const run = await runQueued(await queued("search_term_waste"));
    expect(run.status).toBe("failed");
    expect(run.error).toContain("sql.query returned an error");
  });

  it("cannot call a platform write or any tool outside the skill's read tools", async () => {
    scripts = () => ({
      calls: [
        {
          server: "google_ads",
          tool: "google_ads.update_campaign_budget",
          arguments: { campaign_id: "5000001002", amount_micros: 1 },
        },
      ],
      actions: [],
      report: { answer: "Wrote.", findings: [], caveats: [] },
    });
    const run = await runQueued(await queued("search_term_waste"));
    expect(run.status).toBe("failed");
    expect(run.error).toContain("google_ads.update_campaign_budget returned an error");
    const writes = await demo.database.db
      .select({ id: schema.actions.id })
      .from(schema.actions)
      .where(and(eq(schema.actions.clientId, demo.clientId), eq(schema.actions.skillRunId, run.id)));
    expect(writes).toEqual([]);
  });
});

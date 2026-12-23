import { engineHttp, memoryLedger } from "@citeladder/adapters/kit";
import { NO_WAIT } from "@citeladder/adapters/kit/testing";
import { loadCheck } from "@citeladder/agents";
import { actionSchema, createLogger, type CheckKey } from "@citeladder/core";
import { cleanTablesFor, schema } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { createApp } from "@citeladder/mocks-server";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runJob } from "../jobs.ts";
import { createDemoClient, demoDeps, inlineDeps, seedOnce, type DemoClient } from "../test-support.ts";
import { configured } from "../configured.ts";
import { NO_TARGETS, type ExecutionTargets } from "./targets.ts";

const adminUrl = testDatabaseUrl();
const META = "http://mocks.test/meta/v27.0";
const DEMO_ACCOUNT = "100000000001";
const DAY_MS = 86_400_000;

const writeLogSchema = z.object({
  writes: z.array(z.object({ method: z.string(), path: z.string(), body: z.unknown() })),
});
const budgetSchema = z.object({ daily_budget: z.string() });

describe.skipIf(adminUrl === undefined)("Action execution and measurement on the demo client", () => {
  let demo: DemoClient;
  let clock = new Date("2026-11-05T06:30:00Z");
  let unreachable: string | null = null;
  const mocks = createApp();
  const targets: ExecutionTargets = {
    ...NO_TARGETS,
    meta: configured(() => ({
      http: engineHttp(
        { engine: "meta_ads", baseUrl: META, headers: { authorization: "Bearer test-token" } },
        {
          fetch: (url, init) =>
            unreachable !== null && init?.method === "POST" && url.endsWith(unreachable)
              ? Promise.reject(new Error("Meta unreachable"))
              : Promise.resolve(mocks.request(url, init)),
          logger: createLogger("worker-test", () => undefined),
          retry: NO_WAIT,
        },
      ),
      adAccountId: DEMO_ACCOUNT,
      pageId: null,
      ledger: memoryLedger(),
    })),
  };

  const deps = () => inlineDeps({ ...demoDeps(demo), executionTargets: () => targets, now: () => clock });
  const sweep = () =>
    runJob(deps(), { name: "actions_sweep", id: "sweep", payload: { clientId: demo.clientId }, retried: false });
  const metaWrites = async () =>
    writeLogSchema.parse(await (await mocks.request("/_admin/log?prefix=/meta")).json()).writes;
  const metaBudget = async (id: string) =>
    Number(
      budgetSchema.parse(
        await (
          await mocks.request(`/meta/v27.0/${id}?fields=daily_budget`, { headers: { authorization: "Bearer t" } })
        ).json(),
      ).daily_budget,
    );

  async function scenarioAction(checkKey: CheckKey, fingerprint: string): Promise<Record<string, unknown>> {
    const check = await loadCheck(checkKey);
    const found = check.scenarios
      .flatMap((scenario) => scenario.actions)
      .find((candidate) => candidate["fingerprint"] === fingerprint);
    if (found === undefined) throw new Error(`no scenario action ${fingerprint}`);
    return found;
  }

  async function approved(checkKey: CheckKey, raw: Record<string, unknown>, approval: object = {}) {
    const input = actionSchema.parse({ ...raw, client_id: demo.clientId, check: checkKey });
    const [row] = await demo.database.db
      .insert(schema.actions)
      .values({
        clientId: demo.clientId,
        checkKey,
        title: input.title,
        priority: input.priority,
        estImpactPaiseMonth: input.est_impact_paise_month,
        impactKind: input.impact_kind,
        confidence: input.confidence,
        finding: input.finding,
        evidence: input.evidence,
        reasoning: input.reasoning,
        proposal: input.proposal,
        measurement: input.measurement,
        fingerprint: input.fingerprint,
        status: "approved",
      })
      .returning({ id: schema.actions.id });
    if (row === undefined) throw new Error("no action row");
    await demo.database.db.insert(schema.actionEvents).values({
      clientId: demo.clientId,
      actionId: row.id,
      type: "approved",
      actor: "test-marketer",
      payload: approval,
      at: clock,
    });
    return row.id;
  }

  async function state(actionId: string) {
    const [row] = await demo.database.db
      .select({ status: schema.actions.status })
      .from(schema.actions)
      .where(eq(schema.actions.id, actionId));
    const events = await demo.database.db
      .select({ type: schema.actionEvents.type, payload: schema.actionEvents.payload, at: schema.actionEvents.at })
      .from(schema.actionEvents)
      .where(eq(schema.actionEvents.actionId, actionId))
      .orderBy(schema.actionEvents.at);
    return { status: row?.status, events };
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    await seedOnce(demo, ["ingest_shopify", "ingest_ads"]);
  }, 300_000);

  afterAll(async () => {
    await demo.database.close();
  });

  it("approve → executed through Meta → measured after the window, on a time-travel clock", async () => {
    clock = new Date("2026-11-05T06:30:00Z");
    const raw = await scenarioAction("creative_fatigue", "creative_fatigue:retire_creative:meta:120000004004");
    const actionId = await approved("creative_fatigue", {
      ...raw,
      fingerprint: "creative_fatigue:retire_creative:meta:120000004001",
      proposal: { type: "retire_creative", executor: "meta_mcp", creative_id: "meta:120000004001" },
      measurement: {
        window_days: 14,
        metric: "spend",
        query_id: "campaign_spend",
        params: { campaigns: ["meta:120000001001"] },
      },
    });

    await sweep();
    const executed = await state(actionId);
    expect(executed.status).toBe("measuring");
    expect(executed.events.map((event) => event.type).toSorted()).toEqual(["approved", "executed", "note"]);
    const pauses = (await metaWrites()).filter(
      (write) => z.object({ status: z.literal("PAUSED") }).safeParse(write.body).success,
    );
    expect(pauses).toEqual([expect.objectContaining({ method: "POST", path: "/meta/v27.0/120000003001" })]);

    clock = new Date(clock.getTime() + 7 * DAY_MS);
    await sweep();
    expect((await state(actionId)).status).toBe("measuring");

    clock = new Date("2026-11-20T06:30:00Z");
    await sweep();
    const measured = await state(actionId);
    expect(["verified", "no_effect"]).toContain(measured.status);
    const event = measured.events.find((candidate) => candidate.type === "measured");
    expect(event?.payload).toMatchObject({
      metric: "spend",
      query_id: "campaign_spend",
      time_zone: "Asia/Kolkata",
      before: { from: "2026-10-22", to: "2026-11-05" },
      after: { from: "2026-11-05", to: "2026-11-19" },
    });
    expect(z.object({ before: z.object({ value: z.number() }) }).safeParse(event?.payload).success).toBe(true);

    const writes = (await metaWrites()).length;
    await runJob(deps(), {
      name: "execute_action",
      id: "again",
      payload: { clientId: demo.clientId, actionId },
      retried: true,
    });
    expect(await metaWrites()).toHaveLength(writes);
  });

  it("aborts a Meta budget shift with a note when the live budget drifted from the last sync", async () => {
    clock = new Date("2026-11-06T06:30:00Z");
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const proposal = { ...z.object({ proposal: z.record(z.string(), z.unknown()) }).parse(raw).proposal };
    const metaShift = {
      ...raw,
      fingerprint: "revenue_truth:budget_shift:meta:120000001001>meta:120000001002",
      proposal: { ...proposal, executor: "meta_mcp", to: "meta:120000001002" },
    };
    const before = await metaBudget("120000001001");
    await mocks.request("/meta/v27.0/120000001001", {
      method: "POST",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ daily_budget: before + 1_000 }),
    });
    const actionId = await approved("revenue_truth", metaShift);
    await sweep();
    const aborted = await state(actionId);
    expect(aborted.status).toBe("failed");
    expect(aborted.events.at(-1)).toMatchObject({ type: "execution_failed", payload: { outcome: "drifted" } });
    expect(await metaBudget("120000001001")).toBe(before + 1_000);
  });

  it("applies a Meta budget shift that still matches the last sync, lowering first", async () => {
    clock = new Date("2026-11-07T06:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const proposal = { ...z.object({ proposal: z.record(z.string(), z.unknown()) }).parse(raw).proposal };
    const fromBefore = await metaBudget("120000001001");
    const toBefore = await metaBudget("120000001002");
    const actionId = await approved("revenue_truth", {
      ...raw,
      fingerprint: "revenue_truth:budget_shift:meta:120000001001>meta:120000001002:applied",
      proposal: { ...proposal, executor: "meta_mcp", to: "meta:120000001002" },
    });
    await sweep();
    expect((await state(actionId)).status).toBe("measuring");
    expect(await metaBudget("120000001001")).toBe(fromBefore - 50_000);
    expect(await metaBudget("120000001002")).toBe(toBefore + 50_000);
  });

  it("lowers the Meta source of the demo shift, waits for the Google raise, then measures it", async () => {
    clock = new Date("2026-11-07T07:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const before = await metaBudget("120000001001");
    const actionId = await approved("revenue_truth", raw);
    await sweep();
    const lowered = await state(actionId);
    expect(lowered.status).toBe("executing");
    expect(lowered.events.at(-1)).toMatchObject({
      type: "note",
      payload: {
        kind: "meta_source_lowered",
        by_hand: false,
        raise: { ref: "google:5000001001", daily_paise: 50_000 },
      },
    });
    expect(await metaBudget("120000001001")).toBe(before - 50_000);
    await sweep();
    expect((await state(actionId)).status).toBe("executing");
    expect(await metaBudget("120000001001")).toBe(before - 50_000);

    const { campaigns } = cleanTablesFor(demo.clientId);
    await demo.database.db
      .update(campaigns)
      .set({ dailyBudgetPaise: sql`${campaigns.dailyBudgetPaise} + 50000` })
      .where(and(eq(campaigns.platform, "google"), eq(campaigns.campaignId, "5000001001")));
    clock = new Date("2026-11-07T09:30:00Z");
    await sweep();
    const detected = await state(actionId);
    expect(detected.status).toBe("measuring");
    expect(detected.events.at(-1)).toMatchObject({ type: "executed", payload: { detect: "budget_raised" } });
    await demo.database.db
      .update(campaigns)
      .set({ dailyBudgetPaise: sql`${campaigns.dailyBudgetPaise} - 50000` })
      .where(and(eq(campaigns.platform, "google"), eq(campaigns.campaignId, "5000001001")));

    clock = new Date("2026-11-22T06:30:00Z");
    await sweep();
    const measured = await state(actionId);
    expect(["verified", "no_effect"]).toContain(measured.status);
    expect(measured.events.at(-1)?.type).toBe("measured");
  });

  it("waits for both sides by hand when Meta is not connected for a Meta-source shift", async () => {
    clock = new Date("2026-11-07T08:30:00Z");
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const actionId = await approved("revenue_truth", { ...raw, fingerprint: "revenue_truth:meta_source:no_meta" });
    await runJob(inlineDeps({ ...demoDeps(demo), executionTargets: () => NO_TARGETS, now: () => clock }), {
      name: "execute_action",
      id: "no-meta",
      payload: { clientId: demo.clientId, actionId },
      retried: false,
    });
    const waiting = await state(actionId);
    expect(waiting.status).toBe("executing");
    expect(waiting.events.at(-1)).toMatchObject({
      type: "note",
      payload: { kind: "meta_source_lowered", by_hand: true },
    });
    await demo.database.db.update(schema.actions).set({ status: "declined" }).where(eq(schema.actions.id, actionId));
  });

  it("detects a manual Google change from the next sync, then raises a revert when the guardrail breaks", async () => {
    clock = new Date("2026-11-08T06:30:00Z");
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const parsed = z
      .object({ measurement: z.record(z.string(), z.unknown()), proposal: z.record(z.string(), z.unknown()) })
      .parse(raw);
    const actionId = await approved("revenue_truth", {
      ...raw,
      fingerprint: "revenue_truth:budget_shift:google:5000001002>google:5000001001",
      proposal: { ...parsed.proposal, from: "google:5000001002" },
      measurement: {
        ...parsed.measurement,
        guardrail: { metric: "cpa_paise", campaign: "google:5000001001", op: ">", value: 1 },
      },
    });
    await sweep();
    expect((await state(actionId)).status).toBe("executing");
    await sweep();
    expect((await state(actionId)).status).toBe("executing");

    const { campaigns } = cleanTablesFor(demo.clientId);
    await demo.database.db
      .update(campaigns)
      .set({ dailyBudgetPaise: sql`${campaigns.dailyBudgetPaise} + 50000` })
      .where(and(eq(campaigns.platform, "google"), eq(campaigns.campaignId, "5000001001")));
    clock = new Date("2026-11-09T06:30:00Z");
    await sweep();
    const detected = await state(actionId);
    expect(detected.status).toBe("measuring");
    expect(detected.events.at(-1)).toMatchObject({ type: "executed", payload: { by: "detected", detect: "budget" } });

    clock = new Date("2026-11-12T06:30:00Z");
    await sweep();
    await sweep();
    const revert = await demo.database.db
      .select({ status: schema.actions.status, proposal: schema.actions.proposal })
      .from(schema.actions)
      .where(
        and(
          eq(schema.actions.clientId, demo.clientId),
          eq(schema.actions.fingerprint, `revenue_truth:revert:${actionId}`),
        ),
      );
    expect(revert).toEqual([
      {
        status: "to_review",
        proposal: expect.objectContaining({ from: "google:5000001001", to: "google:5000001002" }),
      },
    ]);
    const notes = (await state(actionId)).events.filter((event) => event.type === "note");
    expect(
      notes.filter((note) => z.object({ kind: z.literal("guardrail_breach") }).safeParse(note.payload).success),
    ).toHaveLength(1);
  });

  it("waits for the marketer on a brief and records an unknown segment result as not measured", async () => {
    clock = new Date("2026-11-05T06:30:00Z");
    const raw = await scenarioAction("lifecycle_gaps", "lifecycle_gaps:segment_campaign:baby_buyers");
    const actionId = await approved("lifecycle_gaps", raw);
    await sweep();
    expect((await state(actionId)).status).toBe("executing");

    const { contacts } = cleanTablesFor(demo.clientId);
    await demo.database.db.update(contacts).set({ segments: [] });
    await demo.database.db.update(schema.actions).set({ status: "measuring" }).where(eq(schema.actions.id, actionId));
    await demo.database.db.insert(schema.actionEvents).values({
      clientId: demo.clientId,
      actionId,
      type: "executed",
      actor: "test-marketer",
      payload: { by: "marketer" },
      at: clock,
    });
    clock = new Date("2026-12-06T06:30:00Z");
    await sweep();
    const measured = await state(actionId);
    expect(measured.status).toBe("no_effect");
    expect(measured.events.at(-1)).toMatchObject({
      type: "measured",
      payload: { outcome: "not_measured", change: null },
    });
  });

  it("records a budget shift that stopped after lowering the source as partly applied", async () => {
    clock = new Date("2026-11-07T07:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const proposal = { ...z.object({ proposal: z.record(z.string(), z.unknown()) }).parse(raw).proposal };
    const toBefore = await metaBudget("120000001002");
    await mocks.request("/meta/v27.0/120000001002", {
      method: "POST",
      headers: { authorization: "Bearer t", "content-type": "application/json" },
      body: JSON.stringify({ daily_budget: toBefore + 1_000 }),
    });
    const actionId = await approved("revenue_truth", {
      ...raw,
      fingerprint: "revenue_truth:budget_shift:meta:120000001001>meta:120000001002:partial",
      proposal: { ...proposal, executor: "meta_mcp", to: "meta:120000001002" },
    });
    await sweep();
    const aborted = await state(actionId);
    expect(aborted.status).toBe("failed");
    expect(aborted.events.find((event) => event.type === "execution_failed")?.payload).toMatchObject({
      outcome: "drifted",
      note: expect.stringMatching(/^partly applied \(applyBudget meta:120000001001\): /),
    });
  });

  it("fails an execution after the allowed attempts and refuses a send the engine cannot make", async () => {
    clock = new Date("2026-11-05T06:30:00Z");
    const raw = await scenarioAction("lifecycle_gaps", "lifecycle_gaps:create_flow:lapsed_12m");
    const actionId = await approved("lifecycle_gaps", raw);
    const broken = inlineDeps({
      ...demoDeps(demo),
      executionTargets: () => {
        throw new Error("N8N_FLOW_SETTINGS_DEMO is not valid JSON");
      },
      now: () => clock,
    });
    const attempt = () =>
      runJob(broken, {
        name: "execute_action",
        id: "broken",
        payload: { clientId: demo.clientId, actionId },
        retried: true,
      });
    await expect(attempt()).rejects.toThrow("not valid JSON");
    await expect(attempt()).rejects.toThrow("not valid JSON");
    expect(await attempt()).toEqual({ aborted: "error" });
    expect((await state(actionId)).status).toBe("failed");

    const send = await scenarioAction("lifecycle_gaps", "lifecycle_gaps:segment_campaign:baby_buyers");
    const sendId = await approved(
      "lifecycle_gaps",
      { ...send, fingerprint: "lifecycle_gaps:segment_campaign:baby_buyers:scheduled" },
      { execution: { engine: "listmonk", campaign_id: 7, send_at: "2026-11-06T04:30:00Z" } },
    );
    await sweep();
    expect((await state(sendId)).status).toBe("approved");
    clock = new Date("2026-11-06T03:15:00Z");
    await sweep();
    const refused = await state(sendId);
    expect(refused.status).toBe("failed");
    expect(refused.events.find((event) => event.type === "execution_failed")).toMatchObject({
      type: "execution_failed",
      payload: { outcome: "refused", note: "Listmonk is not configured" },
    });

    const lateId = await approved(
      "lifecycle_gaps",
      { ...send, fingerprint: "lifecycle_gaps:segment_campaign:baby_buyers:late" },
      { execution: { engine: "listmonk", campaign_id: 7, send_at: "2026-11-06T03:00:00Z" } },
    );
    await sweep();
    expect((await state(lateId)).events.find((event) => event.type === "execution_failed")?.payload).toMatchObject({
      outcome: "refused",
      note: "the approved send time 2026-11-06T03:00:00Z has passed",
    });
  });

  it("keeps the applied first step in the failure note when the second write keeps throwing", async () => {
    clock = new Date("2026-11-07T08:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const raw = await scenarioAction("revenue_truth", "revenue_truth:budget_shift:meta:120000001001>google:5000001001");
    const proposal = { ...z.object({ proposal: z.record(z.string(), z.unknown()) }).parse(raw).proposal };
    const actionId = await approved("revenue_truth", {
      ...raw,
      fingerprint: "revenue_truth:budget_shift:meta:120000001001>meta:120000001002:throws",
      proposal: { ...proposal, executor: "meta_mcp", to: "meta:120000001002" },
    });
    unreachable = "/120000001002";
    const attempt = () =>
      runJob(deps(), {
        name: "execute_action",
        id: "throws",
        payload: { clientId: demo.clientId, actionId },
        retried: true,
      });
    try {
      await expect(attempt()).rejects.toThrow("Meta unreachable");
      await expect(attempt()).rejects.toThrow("Meta unreachable");
      expect(await attempt()).toEqual({ aborted: "error" });
    } finally {
      unreachable = null;
    }
    expect((await state(actionId)).events.find((event) => event.type === "execution_failed")?.payload).toMatchObject({
      outcome: "error",
      note: expect.stringMatching(/^partly applied \(applyBudget meta:120000001001\): /),
    });
  });

  it("aborts a pause without any Meta write when the ad no longer exists as proposed", async () => {
    clock = new Date("2026-11-08T06:30:00Z");
    await mocks.request("/_admin/scenario/demo", { method: "POST" });
    const raw = await scenarioAction("profit_by_product", "profit_by_product:pause_ads:8000000109");
    const proposal = { ...z.object({ proposal: z.record(z.string(), z.unknown()) }).parse(raw).proposal };
    const actionId = await approved("profit_by_product", {
      ...raw,
      fingerprint: "profit_by_product:pause_ads:8000000109:gone",
      proposal: { ...proposal, targets: ["meta:120000009999"] },
    });
    await sweep();
    const aborted = await state(actionId);
    expect(aborted.status).toBe("failed");
    expect(aborted.events.find((event) => event.type === "execution_failed")?.payload).toMatchObject({
      outcome: "drifted",
      note: "ad 120000009999 no longer exists in Meta",
    });
    expect((await metaWrites()).filter((write) => write.method === "POST")).toEqual([]);
  });

  it("fails only the Action that needs a misconfigured engine, and says which setting to fix", async () => {
    clock = new Date("2026-11-08T06:30:00Z");
    const reason = "N8N_FLOW_SETTINGS_DEMO is not valid";
    const misconfigured = inlineDeps({
      ...demoDeps(demo),
      executionTargets: () => ({ ...targets, n8n: { kind: "invalid", reason } }),
      now: () => clock,
    });
    const run = async (actionId: string) =>
      runJob(misconfigured, {
        name: "execute_action",
        id: "misconfigured",
        payload: { clientId: demo.clientId, actionId },
        retried: false,
      });
    const flow = await approved("lifecycle_gaps", {
      ...(await scenarioAction("lifecycle_gaps", "lifecycle_gaps:create_flow:lapsed_12m")),
      fingerprint: "lifecycle_gaps:create_flow:lapsed_12m:misconfigured",
    });
    expect(await run(flow)).toEqual({ aborted: "refused" });
    expect((await state(flow)).events.find((event) => event.type === "execution_failed")?.payload).toMatchObject({
      note: `n8n settings are invalid: ${reason}`,
    });
    const pause = await approved("creative_fatigue", {
      ...(await scenarioAction("creative_fatigue", "creative_fatigue:retire_creative:meta:120000004004")),
      fingerprint: "creative_fatigue:retire_creative:meta:120000004004:misconfigured",
    });
    await run(pause);
    expect((await state(pause)).status).toBe("measuring");
  });

  it("never executes an Action through another client's job", async () => {
    clock = new Date("2026-11-05T06:30:00Z");
    const raw = await scenarioAction("creative_fatigue", "creative_fatigue:retire_creative:meta:120000004004");
    const actionId = await approved("creative_fatigue", raw);
    const other = `${demo.database.prefix}_other`;
    await demo.database.db.insert(schema.clients).values({ id: other, name: "Other", timezone: "Asia/Kolkata" });
    const counts = await runJob(deps(), {
      name: "execute_action",
      id: "cross",
      payload: { clientId: other, actionId },
      retried: false,
    });
    expect(counts).toEqual({ skipped: "action missing" });
    expect((await state(actionId)).status).toBe("approved");
  });
});

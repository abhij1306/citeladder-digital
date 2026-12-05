import { memoryLedger } from "@citeladder/adapters/kit";
import { exchangeSchema, loadScenarios, replay, type Exchange } from "@citeladder/adapters/kit/testing";
import { campaignBodySchemas, campaignRefParamSchema, createLogger, type CampaignChange } from "@citeladder/core";
import { connect, contactBoard, createClient, flowByRef, type Database } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  NOBODY_CONSENTED,
  segmentFilters,
  writeCampaign,
  writeFlow,
  writeSegment,
  type EngineWriteDeps,
} from "./writes.ts";

const adminUrl = testDatabaseUrl();
const NOW = new Date("2026-12-04T06:30:00Z");
const NO_ENV: NodeJS.ProcessEnv = { NODE_ENV: "test" };
const logger = createLogger("engine-writes-test", () => undefined);
const fixtures = (engine: string) =>
  loadScenarios(new URL(`../../../../packages/adapters/${engine}/fixtures/exchanges.json`, import.meta.url));
const consented = { withoutEmailConsent: () => Promise.resolve(0) };

function writeDeps(input: {
  db: Database;
  env: NodeJS.ProcessEnv;
  base: string;
  exchanges: readonly Exchange[];
}): EngineWriteDeps & { readonly recorded: ReturnType<typeof replay> } {
  const recorded = replay(input.base, input.exchanges);
  return {
    recorded,
    db: input.db,
    env: input.env,
    fetch: recorded.fetch,
    logger,
    now: () => NOW,
    ledger: memoryLedger(),
    emailConsent: () => consented,
  };
}

describe("campaign writes in the worker", () => {
  const BASE = "http://listmonk.test";
  const ENV = { ...NO_ENV, LISTMONK_BASE_URL: BASE, LISTMONK_API_USER: "citeladder-api", LISTMONK_API_TOKEN: "secret" };
  const KEY = "4f8e2b7a-1c3d-4e5f-8a9b-0c1d2e3f4a5b";
  const scenario = fixtures("listmonk");
  const unused = connect("postgres://unused@127.0.0.1:9/unused");
  const client = { id: "demo", timeZone: "Asia/Kolkata" };
  const deps = (exchanges: readonly Exchange[], env: NodeJS.ProcessEnv = ENV) =>
    writeDeps({ db: unused.db, env, base: BASE, exchanges });
  const request = (ref: string, change: CampaignChange) => ({ client, ref: campaignRefParamSchema.parse(ref), change });
  const schedule = campaignBodySchemas.schedule.parse({ at: "2026-12-08T10:00", key: KEY });
  const pause: CampaignChange = { verb: "pause", key: KEY };

  afterAll(async () => {
    await unused.close();
  });

  it("pauses a running Listmonk campaign through the adapter", async () => {
    const ready = deps(scenario("pause_running"));
    expect(await writeCampaign(ready, request("email:11", pause))).toEqual({ kind: "applied", ref: "11" });
    expect(ready.recorded.unused()).toEqual([]);
  });

  it("reports drift when the campaign is no longer in the state the marketer saw", async () => {
    const outcome = await writeCampaign(deps(scenario("schedule_running")), request("email:11", schedule));
    expect(outcome).toEqual({ kind: "drifted", note: "campaign 11 is running, expected draft" });
  });

  it("reports a failed write when Listmonk rejects the second step", async () => {
    const ready = deps([
      ...scenario("schedule_draft").slice(0, 4),
      { method: "PUT", path: "/api/campaigns/12/status", status: 400, response: { message: "bad state" } },
    ]);
    expect(await writeCampaign(ready, request("email:12", schedule))).toEqual({ kind: "failed" });
    expect(ready.recorded.calls.map((call) => `${call.method} ${call.path}`)).toContain("PUT /api/campaigns/12");
  });

  it("refuses to schedule when the audience holds subscribers without stored email consent", async () => {
    const ready = { ...deps(scenario("schedule_unconsented")), emailConsent: () => NOBODY_CONSENTED };
    expect(await writeCampaign(ready, request("email:12", schedule))).toEqual({
      kind: "refused",
      note: "2 subscribers of campaign 12 have no stored email consent",
    });
    expect(ready.recorded.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("refuses campaigns that belong to another client's lists and sends tests to the given addresses", async () => {
    expect((await writeCampaign(deps(scenario("other_client")), request("email:13", pause))).kind).toBe("refused");
    const ready = deps(scenario("send_test"));
    const change = campaignBodySchemas.test.parse({ to: ["team@cube27.test"], key: KEY });
    expect(await writeCampaign(ready, request("email:12", change))).toEqual({ kind: "applied", ref: "12" });
    expect(ready.recorded.calls.at(-1)).toMatchObject({ method: "POST", path: "/api/campaigns/12/test" });
  });

  it("answers without calling an engine when it cannot apply the change", async () => {
    const unconfigured = deps([], NO_ENV);
    expect(await writeCampaign(unconfigured, request("email:12", pause))).toEqual({ kind: "not_connected" });
    expect(await writeCampaign(unconfigured, request("whatsapp:wa_winter_throws", pause))).toEqual({
      kind: "unsupported",
    });
    const past = campaignBodySchemas.schedule.parse({ at: "2026-12-04T11:00", key: KEY });
    expect(await writeCampaign(unconfigured, request("email:12", past))).toEqual({ kind: "past" });
    const ready = deps([]);
    expect(await writeCampaign(ready, request("email:email_weekend_sale", pause))).toMatchObject({ kind: "refused" });
    expect([...unconfigured.recorded.calls, ...ready.recorded.calls]).toEqual([]);
  });
});

describe("segment rules", () => {
  it("turns the marketer's rule into Twenty filters", () => {
    const key = "9a7c1e52-6b0d-4f3a-8e21-5c4b3a2d1f00";
    expect(segmentFilters({ name: "Pune", who: "city", city: "Pune", key })).toEqual([
      { field: "city", subField: null, operand: "IS", value: "Pune" },
    ]);
    expect(segmentFilters({ name: "Chat", who: "whatsapp", key })).toEqual([
      { field: "whatsappOptIn", subField: null, operand: "IS", value: "true" },
    ]);
  });
});

describe.skipIf(adminUrl === undefined)("flow and segment writes in the worker", () => {
  const N8N = "http://n8n.test";
  const TWENTY = "http://twenty.test";
  const WORKFLOW = "qIADNMj70baO3JfO";
  const FLOW_REF = "abandoned_checkout:cart_abandoners";
  const KEY = "5d0c8f2e-3f6a-4c1b-8a7e-2b9d4e6f1a30";
  const n8nScenario = fixtures("n8n");
  const twentyScenario = fixtures("twenty");
  let database: TestDatabase;
  let clientId: string;

  const scoped = (exchanges: readonly Exchange[]): Exchange[] =>
    z
      .array(exchangeSchema)
      .parse(JSON.parse(JSON.stringify(exchanges).replaceAll("client:demo", `client:${clientId}`)));
  const n8nEnv = { ...NO_ENV, N8N_BASE_URL: N8N, N8N_API_KEY: "n8n-key" };
  const twentyEnv = () => ({ ...NO_ENV, TWENTY_BASE_URL: TWENTY, [`TWENTY_API_KEY_${clientId.toUpperCase()}`]: "key" });
  const flowDeps = (exchanges: readonly Exchange[], env: NodeJS.ProcessEnv = n8nEnv) =>
    writeDeps({ db: database.db, env, base: N8N, exchanges });
  const flowRequest = (change: Parameters<typeof writeFlow>[1]["change"]) => ({
    client: { id: clientId, timeZone: "Asia/Kolkata" },
    flow: { flowRef: FLOW_REF, workflowId: WORKFLOW },
    change,
  });
  const stored = () => flowByRef(database.db, { clientId, flowRef: FLOW_REF });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_writes`;
    await createClient(database.db, { client: { slug: clientId, name: "Writes client" }, actor: "test" });
    await database.db.execute(
      sql.raw(`insert into "c_${clientId}".flows (flow_ref, workflow_id, name, template, active, params)
        values ('${FLOW_REF}', '${WORKFLOW}', 'Abandoned checkout', 'abandoned_checkout', true,
        '{"offer_code":"CART5","discount_percent":5}'::jsonb)`),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it("says n8n is not connected and changes nothing without the worker's n8n key", async () => {
    const outcome = await writeFlow(flowDeps([], NO_ENV), flowRequest({ kind: "active", active: false, key: KEY }));
    expect(outcome).toEqual({ kind: "not_connected" });
    expect(await stored()).toMatchObject({ active: true });
  });

  it("pauses the flow and saves a param change, recording both", async () => {
    const paused = await writeFlow(
      flowDeps(scoped(n8nScenario("deactivate"))),
      flowRequest({ kind: "active", active: false, key: KEY }),
    );
    expect(paused).toEqual({ kind: "applied", ref: WORKFLOW });
    const saved = await writeFlow(
      flowDeps(scoped(n8nScenario("update_params"))),
      flowRequest({ kind: "params", expected: { offer_code: "CART5" }, params: { offer_code: "CART7" }, key: KEY }),
    );
    expect(saved).toEqual({ kind: "applied", ref: WORKFLOW });
    expect(await stored()).toMatchObject({ active: false, params: { offer_code: "CART7", discount_percent: 5 } });
  });

  it("leaves the stored flow alone when n8n reports drift or the call fails", async () => {
    const drifted = await writeFlow(
      flowDeps(scoped(n8nScenario("update_params_drifted"))),
      flowRequest({ kind: "params", expected: { discount_percent: 10 }, params: { discount_percent: 12 }, key: KEY }),
    );
    expect(drifted.kind).toBe("drifted");
    const refusedPost: Exchange = { method: "POST", path: `/api/v1/workflows/${WORKFLOW}/deactivate`, status: 400 };
    const failed = await writeFlow(
      flowDeps([...scoped(n8nScenario("deactivate")).slice(0, 1), refusedPost]),
      flowRequest({ kind: "active", active: false, key: KEY }),
    );
    expect(failed).toEqual({ kind: "failed" });
    expect(await stored()).toMatchObject({ active: false, params: { offer_code: "CART7", discount_percent: 5 } });
  });

  it("creates a segment in Twenty, lists it, and passes on Twenty's refusal", async () => {
    const segmentDeps = (name: string | null, env: NodeJS.ProcessEnv) =>
      writeDeps({ db: database.db, env, base: TWENTY, exchanges: name === null ? [] : twentyScenario(name) });
    const buyers = { name: "Buyers", who: "email" as const, key: KEY };
    expect(await writeSegment(segmentDeps(null, NO_ENV), { clientId, segment: buyers })).toEqual({
      kind: "not_connected",
    });
    expect(await writeSegment(segmentDeps("create_segment", twentyEnv()), { clientId, segment: buyers })).toEqual({
      kind: "applied",
      ref: "buyers",
    });
    const pune = { name: "Pune buyers", who: "city" as const, city: "Pune", key: KEY };
    expect(await writeSegment(segmentDeps("create_segment_again", twentyEnv()), { clientId, segment: pune })).toEqual({
      kind: "refused",
      note: "Twenty people have no field city",
    });
    const board = await contactBoard(database.db, clientId);
    expect(board.segments.map((row) => [row.segmentId, row.name])).toEqual([["buyers", "Buyers"]]);
  });
});

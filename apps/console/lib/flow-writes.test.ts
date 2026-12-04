import { readFileSync } from "node:fs";
import { exchangeSchema, replay, type Exchange } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { createClient, flowByRef, flowBoard } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { writeFlow, type FlowDeps } from "./flow-writes";

const adminUrl = testDatabaseUrl();
const BASE = "http://n8n.test";
const WORKFLOW = "qIADNMj70baO3JfO";
const FLOW_REF = "abandoned_checkout:cart_abandoners";
const KEY = "5d0c8f2e-3f6a-4c1b-8a7e-2b9d4e6f1a30";
const fixtures = z
  .record(z.string(), z.array(exchangeSchema))
  .parse(
    JSON.parse(
      readFileSync(new URL("../../../packages/adapters/n8n/fixtures/exchanges.json", import.meta.url), "utf8"),
    ),
  );

describe.skipIf(adminUrl === undefined)("flow writes through n8n", () => {
  let database: TestDatabase;
  let clientId: string;

  const scenario = (name: string): Exchange[] =>
    z
      .array(exchangeSchema)
      .parse(JSON.parse(JSON.stringify(fixtures[name] ?? []).replaceAll("client:demo", `client:${clientId}`)));

  const deps = (exchanges: readonly Exchange[], env: NodeJS.ProcessEnv): FlowDeps => ({
    env,
    fetch: replay(BASE, exchanges).fetch,
    logger: createLogger("flow-writes-test", () => undefined),
    db: database.db,
    now: () => new Date("2026-12-04T06:30:00Z"),
  });
  const connected: NodeJS.ProcessEnv = { NODE_ENV: "test", N8N_BASE_URL: BASE, N8N_API_KEY: "n8n-key" };
  const unset: NodeJS.ProcessEnv = { NODE_ENV: "test" };
  const request = (change: Parameters<typeof writeFlow>[1]["change"]) => ({
    client: { id: clientId, timeZone: "Asia/Kolkata" },
    flow: { flowRef: FLOW_REF, workflowId: WORKFLOW },
    change,
  });
  const stored = () => flowByRef(database.db, { clientId, flowRef: FLOW_REF });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_flows`;
    await createClient(database.db, { client: { slug: clientId, name: "Flows client" }, actor: "test" });
    await database.db.execute(
      sql.raw(`insert into "c_${clientId}".flows (flow_ref, workflow_id, name, template, active, params)
        values ('${FLOW_REF}', '${WORKFLOW}', 'Abandoned checkout', 'abandoned_checkout', true,
        '{"offer_code":"CART5","discount_percent":5}'::jsonb)`),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it("says n8n is not connected and changes nothing when the client has no n8n", async () => {
    const outcome = await writeFlow(deps([], unset), request({ kind: "active", active: false, key: KEY }));
    expect(outcome).toEqual({ kind: "not_connected" });
    expect(await stored()).toMatchObject({ active: true });
  });

  it("pauses the flow in n8n and records the new state", async () => {
    const outcome = await writeFlow(
      deps(scenario("deactivate"), connected),
      request({ kind: "active", active: false, key: KEY }),
    );
    expect(outcome).toEqual({ kind: "applied", ref: WORKFLOW });
    expect(await stored()).toMatchObject({ active: false });
  });

  it("saves a param change and keeps other params", async () => {
    const outcome = await writeFlow(
      deps(scenario("update_params"), connected),
      request({ kind: "params", expected: { offer_code: "CART5" }, params: { offer_code: "CART7" }, key: KEY }),
    );
    expect(outcome).toEqual({ kind: "applied", ref: WORKFLOW });
    expect((await stored())?.params).toEqual({ offer_code: "CART7", discount_percent: 5 });
  });

  it("leaves the stored flow alone when n8n reports drift or the call fails", async () => {
    const drifted = await writeFlow(
      deps(scenario("update_params_drifted"), connected),
      request({ kind: "params", expected: { discount_percent: 10 }, params: { discount_percent: 12 }, key: KEY }),
    );
    expect(drifted.kind).toBe("drifted");
    const refusedPost: Exchange = { method: "POST", path: `/api/v1/workflows/${WORKFLOW}/deactivate`, status: 400 };
    const failed = await writeFlow(
      deps([...scenario("deactivate").slice(0, 1), refusedPost], connected),
      request({ kind: "active", active: false, key: KEY }),
    );
    expect(failed).toEqual({ kind: "failed" });
    expect(await stored()).toMatchObject({ active: false, params: { offer_code: "CART7", discount_percent: 5 } });
  });

  it("reads flows and step totals for the window only", async () => {
    await database.db.execute(
      sql.raw(`insert into "c_${clientId}".flow_steps_daily (flow_ref, step_ref, date, entered, completed) values
        ('${FLOW_REF}', 'Checkout started', '2026-11-03', 4, 4),
        ('${FLOW_REF}', 'Checkout started', '2026-11-30', 6, 6),
        ('${FLOW_REF}', 'Checkout started', '2026-12-01', 50, 50)`),
    );
    const range = {
      from: "2026-11-01",
      to: "2026-11-30",
      start: new Date("2026-10-31T18:30:00Z"),
      end: new Date("2026-11-30T18:30:00Z"),
    };
    const board = await flowBoard(database.db, { clientId, range });
    expect(board.flows.map((flow) => flow.name)).toEqual(["Abandoned checkout"]);
    expect(board.steps).toEqual([{ flowRef: FLOW_REF, stepRef: "Checkout started", entered: 10, completed: 10 }]);
  });
});

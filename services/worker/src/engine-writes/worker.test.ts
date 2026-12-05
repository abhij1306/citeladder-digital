import { memoryLedger } from "@citeladder/adapters/kit";
import { CAMPAIGN_WRITE_JOB, createLogger, FLOW_WRITE_JOB, SEGMENT_WRITE_JOB } from "@citeladder/core";
import { createClient, schema } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { desc, like, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runEngineWrite } from "./worker.ts";
import { NOBODY_CONSENTED, type EngineWriteDeps } from "./writes.ts";

const adminUrl = testDatabaseUrl();
const ACTOR = "marketer@cube27.test";
const KEY = "0c6f1b2a-7d3e-4f5a-9b8c-1d2e3f4a5b6c";
const FLOW_REF = "abandoned_checkout:cart_abandoners";
const NOW = new Date("2026-12-04T06:30:00Z");
const requestedAt = "2026-12-04T06:29:30.000Z";

describe.skipIf(adminUrl === undefined)("engine write jobs", () => {
  let database: TestDatabase;
  let clientId: string;
  let calls: string[];

  const deps = (): EngineWriteDeps => ({
    db: database.db,
    env: { NODE_ENV: "test" },
    fetch: (input) => {
      calls.push(String(input));
      return Promise.reject(new Error("no engine in this test"));
    },
    logger: createLogger("engine-write-jobs-test", () => undefined),
    now: () => NOW,
    ledger: memoryLedger(),
    emailConsent: () => NOBODY_CONSENTED,
  });
  const audits = (target: string) =>
    database.db
      .select({ actor: schema.auditLog.actor, verb: schema.auditLog.verb, payload: schema.auditLog.payload })
      .from(schema.auditLog)
      .where(like(schema.auditLog.target, target))
      .orderBy(desc(schema.auditLog.id));

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_jobs`;
    calls = [];
    await createClient(database.db, { client: { slug: clientId, name: "Jobs client" }, actor: "test" });
    await database.db.execute(
      sql.raw(`insert into "c_${clientId}".flows (flow_ref, workflow_id, name, template, active, params)
        values ('${FLOW_REF}', 'wf1', 'Abandoned checkout', 'abandoned_checkout', true, '{}'::jsonb)`),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it("runs a flow pause with the worker's engine settings and audits it as the marketer", async () => {
    const data = {
      clientId,
      actor: ACTOR,
      requestedAt,
      flowRef: FLOW_REF,
      change: { kind: "active", active: false, key: KEY },
    };
    expect(await runEngineWrite(deps(), { name: FLOW_WRITE_JOB, data })).toEqual({ kind: "not_connected" });
    expect(await audits(`flow:${clientId}:${FLOW_REF}`)).toEqual([
      { actor: ACTOR, verb: "flow.active", payload: { outcome: "not_connected", change: { active: false } } },
    ]);
  });

  it("refuses a flow that is gone and a client that is not active, auditing both", async () => {
    const gone = {
      clientId,
      actor: ACTOR,
      requestedAt,
      flowRef: "missing",
      change: { kind: "active", active: true, key: KEY },
    };
    expect(await runEngineWrite(deps(), { name: FLOW_WRITE_JOB, data: gone })).toEqual({
      kind: "refused",
      note: "This flow is no longer in the client's list.",
    });
    const segment = { name: "Pune buyers", who: "city", city: "Pune", key: KEY };
    const inactive = { clientId: "zz_nobody", actor: ACTOR, requestedAt, segment };
    expect(await runEngineWrite(deps(), { name: SEGMENT_WRITE_JOB, data: inactive })).toEqual({
      kind: "refused",
      note: "This client is not active.",
    });
    expect(await audits("segment:zz_nobody:%")).toEqual([
      { actor: ACTOR, verb: "segment.create", payload: { outcome: "refused", who: "city" } },
    ]);
  });

  it("keeps non-email campaigns out of engine writes", async () => {
    const data = {
      clientId,
      actor: ACTOR,
      requestedAt,
      ref: { platform: "whatsapp", campaignId: "wa_winter_throws" },
      change: { verb: "pause", key: KEY },
    };
    expect(await runEngineWrite(deps(), { name: CAMPAIGN_WRITE_JOB, data })).toEqual({ kind: "unsupported" });
    expect(await audits(`campaign:${clientId}:whatsapp:%`)).toEqual([
      { actor: ACTOR, verb: "campaign.pause", payload: { outcome: "unsupported" } },
    ]);
  });

  it("refuses a change that waited past its deadline without calling an engine", async () => {
    const data = {
      clientId,
      actor: ACTOR,
      requestedAt: "2026-12-04T06:24:00.000Z",
      flowRef: FLOW_REF,
      change: { kind: "active", active: true, key: KEY },
    };
    expect(await runEngineWrite(deps(), { name: FLOW_WRITE_JOB, data })).toMatchObject({ kind: "refused" });
    expect(calls).toEqual([]);
  });

  it("rejects unknown jobs and malformed payloads before touching an engine or the audit log", async () => {
    const before = await audits("%");
    await expect(runEngineWrite(deps(), { name: "drop_tables", data: {} })).rejects.toThrow("unknown engine write job");
    await expect(
      runEngineWrite(deps(), {
        name: CAMPAIGN_WRITE_JOB,
        data: {
          clientId,
          actor: ACTOR,
          requestedAt,
          ref: { platform: "email", campaignId: "12" },
          change: { verb: "pause" },
        },
      }),
    ).rejects.toThrow();
    expect(await audits("%")).toHaveLength(before.length);
    expect(calls).toEqual([]);
  });
});

import { CAMPAIGN_WRITE_JOB, ENGINE_WRITE_QUEUE, FLOW_WRITE_JOB, type EngineWriteRequest } from "@citeladder/core";
import { schema } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { like } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { WaitedAnswer, WaitedJob } from "./agent-queue";
import { requestEngineWrite } from "./engine-writes";

const adminUrl = testDatabaseUrl();
const KEY = "7b1d3c5e-2a4f-4b6d-8e0a-9c1b2d3e4f5a";
const ACTOR = "marketer@cube27.test";

const pause: EngineWriteRequest = {
  job: CAMPAIGN_WRITE_JOB,
  payload: {
    clientId: "demo",
    actor: ACTOR,
    requestedAt: "2026-12-04T06:30:00.000Z",
    ref: { platform: "email", campaignId: "11" },
    change: { verb: "pause", key: KEY },
  },
};

describe.skipIf(adminUrl === undefined)("Console engine writes go through the worker queue", () => {
  let database: TestDatabase;
  let queued: WaitedJob[];

  const answering = (answer: WaitedAnswer) => ({
    db: database.db,
    run: (job: WaitedJob) => {
      queued.push(job);
      return Promise.resolve(answer);
    },
  });
  const audits = () =>
    database.db
      .select({ actor: schema.auditLog.actor, verb: schema.auditLog.verb, payload: schema.auditLog.payload })
      .from(schema.auditLog)
      .where(like(schema.auditLog.target, "campaign:demo:%"));

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
  });

  afterAll(async () => {
    await database.close();
  });

  it("queues one job per idempotency key, holding no engine settings, and passes on the worker's outcome", async () => {
    queued = [];
    const outcome = await requestEngineWrite(
      answering({ kind: "finished", value: { kind: "applied", ref: "11" } }),
      pause,
    );
    expect(outcome).toEqual({ kind: "applied", ref: "11" });
    expect(queued).toEqual([
      {
        queue: ENGINE_WRITE_QUEUE,
        name: CAMPAIGN_WRITE_JOB,
        data: pause.payload,
        jobId: `campaign_write--demo--${KEY}`,
      },
    ]);
    expect(await audits()).toEqual([]);
  });

  it("says the change is queued when the worker has not finished in time, and failed when its job failed", async () => {
    queued = [];
    expect(await requestEngineWrite(answering({ kind: "pending" }), pause)).toEqual({ kind: "queued" });
    expect(await requestEngineWrite(answering({ kind: "job_failed" }), pause)).toEqual({ kind: "failed" });
    expect(await requestEngineWrite(answering({ kind: "finished", value: { kind: "sent" } }), pause)).toEqual({
      kind: "failed",
    });
    expect(await audits()).toEqual([{ actor: ACTOR, verb: "campaign.pause", payload: { outcome: "failed" } }]);
  });

  it("audits a write the queue did not take", async () => {
    queued = [];
    expect(await requestEngineWrite(answering({ kind: "unavailable" }), pause)).toEqual({ kind: "unavailable" });
    expect(await audits()).toContainEqual({
      actor: ACTOR,
      verb: "campaign.pause",
      payload: { outcome: "unavailable" },
    });
  });

  it("refuses a payload the worker would reject before queueing it", async () => {
    queued = [];
    const bad: EngineWriteRequest = {
      job: FLOW_WRITE_JOB,
      payload: {
        clientId: "Not A Slug",
        actor: ACTOR,
        requestedAt: "2026-12-04T06:30:00.000Z",
        flowRef: "f1",
        change: { kind: "active", active: true, key: KEY },
      },
    };
    expect(await requestEngineWrite(answering({ kind: "pending" }), bad)).toEqual({ kind: "unavailable" });
    expect(queued).toEqual([]);
  });
});

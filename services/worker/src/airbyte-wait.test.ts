import { testDatabaseUrl } from "@citeladder/db/testing";
import type { AirbyteSyncs, SyncRunStatus, SyncStatus } from "@citeladder/ingest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  runJob,
  SYNC_MAX_POLLS,
  SYNC_POLL_MS,
  type ChainInput,
  type FollowUp,
  type JobDeps,
  type JobName,
} from "./jobs.ts";
import { createDemoClient, demoDeps, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const RUN = { connectionId: "6f1c9a9e-4f53-4f5e-9b7f-0a5f0d7d8c11", jobId: "41" };

function syncs(statuses: SyncStatus["kind"][], notStarted: readonly string[] = []): AirbyteSyncs {
  const queue = [...statuses];
  return {
    loads: ({ target }) => target === "ads",
    start: ({ target }) =>
      Promise.resolve(
        target === "ads"
          ? { kind: "started", runs: [RUN], notStarted }
          : { kind: "skipped", reason: "no Airbyte connection for shopify" },
      ),
    status: (runs) => {
      const kind = queue.shift() ?? "running";
      const statusRuns: SyncRunStatus[] = runs.map((run) => ({ ...run, status: kind }));
      return Promise.resolve(
        kind === "failed" ? { kind, runs: statusRuns, failed: statusRuns } : { kind, runs: statusRuns },
      );
    },
  };
}

describe.skipIf(adminUrl === undefined)("Airbyte ingestion in the worker", () => {
  let demo: DemoClient;
  const chained: { name: JobName; input: ChainInput }[] = [];
  const followed: FollowUp[] = [];

  function deps(statuses: SyncStatus["kind"][], notStarted: readonly string[] = []): JobDeps {
    return {
      ...demoDeps(demo),
      tracking: { kind: "airbyte", syncs: syncs(statuses, notStarted) },
      enqueue: (name, input) => {
        chained.push({ name, input });
        return Promise.resolve();
      },
      followUp: (job) => {
        followed.push(job);
        return Promise.resolve();
      },
    };
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
  });

  afterAll(async () => {
    await demo.database.close();
  });

  it("starts syncs without waiting, polls them on a delayed job and refreshes once they succeed", async () => {
    const worker = deps(["running", "succeeded"]);
    const payload = { clientId: demo.clientId };
    await expect(runJob(worker, { name: "ingest_ads", id: "ads-1", payload, retried: false })).resolves.toEqual({
      airbyteJobs: 1,
    });
    await expect(runJob(worker, { name: "ingest_shopify", id: "shop-1", payload, retried: false })).resolves.toEqual({
      skipped: "no Airbyte connection for shopify",
    });
    const [first] = followed;
    expect(first).toMatchObject({ name: "ingest_wait", delayMs: SYNC_POLL_MS, payload: { polls: 0, runs: [RUN] } });
    if (first?.name !== "ingest_wait") throw new Error("expected an ingest_wait follow-up");

    await expect(
      runJob(worker, { name: "ingest_wait", id: first.jobId, payload: first.payload, retried: false }),
    ).resolves.toEqual({ running: 1, polls: 1 });
    const second = followed[1];
    if (second?.name !== "ingest_wait") throw new Error("expected a second poll");
    expect(second.jobId).not.toBe(first.jobId);
    expect(chained).toEqual([]);

    await expect(
      runJob(worker, { name: "ingest_wait", id: second.jobId, payload: second.payload, retried: false }),
    ).resolves.toEqual({ synced: 1 });
    expect(chained).toEqual([
      { name: "refresh", input: { clientId: demo.clientId, after: second.jobId, rematchAll: false } },
    ]);
  });

  it("fails the job when a sync fails or keeps running past the poll limit", async () => {
    const wait = { clientId: demo.clientId, target: "ads", runs: [RUN], polls: 0 };
    await expect(
      runJob(deps(["failed"]), { name: "ingest_wait", id: "wait-failed", payload: wait, retried: false }),
    ).rejects.toThrow(`Airbyte sync failed for ${RUN.connectionId}`);
    await expect(
      runJob(deps(["running"]), {
        name: "ingest_wait",
        id: "wait-long",
        payload: { ...wait, polls: SYNC_MAX_POLLS - 1 },
        retried: false,
      }),
    ).rejects.toThrow("still running");
  });

  it("waits for the syncs that started and fails the job so a retry starts the others", async () => {
    followed.length = 0;
    const payload = { clientId: demo.clientId };
    await expect(
      runJob(deps([], ["c2"]), { name: "ingest_ads", id: "ads-partial", payload, retried: false }),
    ).rejects.toThrow("Airbyte syncs did not start for c2");
    expect(followed).toMatchObject([{ name: "ingest_wait", payload: { runs: [RUN] } }]);
  });

  it("does nothing on a poll left over after INGEST_MODE went back to fixture", async () => {
    const fixture = { ...deps([]), tracking: { kind: "fixture" as const } };
    const wait = { clientId: demo.clientId, target: "ads", runs: [RUN], polls: 3 };
    await expect(
      runJob(fixture, { name: "ingest_wait", id: "wait-off", payload: wait, retried: false }),
    ).resolves.toEqual({ skipped: "INGEST_MODE is not airbyte" });
  });
});

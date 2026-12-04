import { describe, expect, it } from "vitest";
import { createAirbyteSyncs, summarizeSyncs } from "./airbyte-sync.ts";
import { syncTrackingFromEnv } from "./env.ts";
import { fakeAirbyte } from "./testing/fake-airbyte.ts";

const META = "6f1c9a9e-4f53-4f5e-9b7f-0a5f0d7d8c11";
const GOOGLE = "1d2e3f40-5a6b-4c7d-8e9f-0a1b2c3d4e5f";
const connections = { demo: { ads: [META, GOOGLE] } };

describe("Airbyte sync trigger and status", () => {
  it("starts one sync per connection and reports running until every job succeeds", async () => {
    const fake = fakeAirbyte();
    const syncs = createAirbyteSyncs(fake.client, connections);
    const started = await syncs.start({ clientId: "demo", target: "ads" });
    if (started.kind !== "started") throw new Error(`expected started, got ${started.kind}`);
    expect(started.runs).toEqual([
      { connectionId: META, jobId: "101" },
      { connectionId: GOOGLE, jobId: "102" },
    ]);
    expect(started.notStarted).toEqual([]);

    fake.setJob("101", "succeeded");
    fake.setJob("102", "running");
    await expect(syncs.status(started.runs)).resolves.toMatchObject({ kind: "running" });

    fake.setJob("102", "succeeded");
    await expect(syncs.status(started.runs)).resolves.toEqual({
      kind: "succeeded",
      runs: [
        { connectionId: META, jobId: "101", status: "succeeded" },
        { connectionId: GOOGLE, jobId: "102", status: "succeeded" },
      ],
    });
  });

  it("reports which runs failed or were cancelled", async () => {
    const fake = fakeAirbyte();
    const syncs = createAirbyteSyncs(fake.client, connections);
    const started = await syncs.start({ clientId: "demo", target: "ads" });
    if (started.kind !== "started") throw new Error(`expected started, got ${started.kind}`);
    fake.setJob("101", "cancelled");
    fake.setJob("102", "succeeded");
    const status = await syncs.status(started.runs);
    expect(status.kind).toBe("failed");
    expect(status.kind === "failed" ? status.failed.map((run) => run.connectionId) : []).toEqual([META]);
  });

  it("skips a client without a connection and refuses an empty status check", async () => {
    const fake = fakeAirbyte();
    const syncs = createAirbyteSyncs(fake.client, connections);
    await expect(syncs.start({ clientId: "demo", target: "shopify" })).resolves.toEqual({
      kind: "skipped",
      reason: "no Airbyte connection for shopify",
    });
    await expect(syncs.start({ clientId: "other", target: "ads" })).resolves.toMatchObject({ kind: "skipped" });
    await expect(syncs.status([])).rejects.toThrow("no Airbyte sync runs");
    expect(fake.calls).toEqual([]);
  });

  it("keeps the jobs that started when another connection's trigger fails", async () => {
    const fake = fakeAirbyte();
    const failing = {
      ...fake.client,
      triggerSync: (id: string) =>
        id === GOOGLE ? Promise.reject(new Error("HTTP 500")) : fake.client.triggerSync(id),
    };
    const syncs = createAirbyteSyncs(failing, connections);
    await expect(syncs.start({ clientId: "demo", target: "ads" })).resolves.toEqual({
      kind: "started",
      runs: [{ connectionId: META, jobId: "101" }],
      notStarted: [GOOGLE],
    });
    const none = createAirbyteSyncs(
      { ...fake.client, triggerSync: () => Promise.reject(new Error("HTTP 500")) },
      connections,
    );
    await expect(none.start({ clientId: "demo", target: "ads" })).rejects.toThrow("HTTP 500");
  });

  it("treats an incomplete attempt as still running", () => {
    expect(summarizeSyncs([{ connectionId: META, jobId: "1", status: "incomplete" }]).kind).toBe("running");
  });

  it("is only available in Airbyte mode", () => {
    expect(syncTrackingFromEnv({})).toEqual({ kind: "fixture" });
    const tracking = syncTrackingFromEnv({
      INGEST_MODE: "airbyte",
      AIRBYTE_API_BASE: "http://airbyte.internal:8000/api/public/v1",
      AIRBYTE_CLIENT_ID: "client",
      AIRBYTE_CLIENT_SECRET: "secret",
      AIRBYTE_CONNECTIONS: JSON.stringify(connections),
    });
    expect(tracking.kind).toBe("airbyte");
  });
});

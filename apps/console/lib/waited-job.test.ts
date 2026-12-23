import { AD_VISUAL_QUEUE } from "@citeladder/core";
import { afterEach, describe, expect, it } from "vitest";
import { runWaitedJob } from "./agent-queue";

const holder = globalThis as { citeladderWaitedQueues?: unknown };
const job = { queue: AD_VISUAL_QUEUE, name: "ad_generate", data: {}, jobId: "job-1" } as const;

function askWith(getJob: () => Promise<unknown>) {
  const queue = { add: () => Promise.reject(new Error("the reply was lost")), getJob };
  holder.citeladderWaitedQueues = new Map([[AD_VISUAL_QUEUE, { queue, events: { waitUntilReady: async () => null } }]]);
  return runWaitedJob({ NODE_ENV: "test", REDIS_URL: "redis://localhost:6379" }, job, 1);
}

describe("a job whose queueing failed", () => {
  afterEach(() => {
    delete holder.citeladderWaitedQueues;
  });

  it("is looked up before it is called absent", async () => {
    expect(await askWith(async () => ({ id: "job-1" }))).toEqual({ kind: "pending" });
    expect(await askWith(async () => undefined)).toEqual({ kind: "unavailable" });
    expect(await askWith(() => Promise.reject(new Error("no answer")))).toEqual({
      kind: "unavailable",
      mayBeQueued: true,
    });
  });
});

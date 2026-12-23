import { randomBytes } from "node:crypto";
import { AGENT_RUN_JOB, CHECK_DEFAULTS, CHECK_KEYS, manualRunJobId } from "@citeladder/core";
import { Queue } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { queueRuns } from "./agent-queue";
import {
  CHECK_INFO,
  connectionRequestSchema,
  formatUsdMicros,
  runRequestSchema,
  scheduleLabel,
  shortDate,
  shortDateTime,
} from "./settings";

describe("agent schedules and costs as marketers read them", () => {
  it("names every default schedule the way Settings shows them", () => {
    expect(CHECK_KEYS.map((key) => [CHECK_INFO[key].name, scheduleLabel(CHECK_DEFAULTS[key].scheduleCron)])).toEqual([
      ["Revenue truth", "Weekly, Mon 06:00"],
      ["Profit by product", "Daily 06:00"],
      ["Feed and listing audit", "Weekly, Wed 06:00"],
      ["Paid vs AI answers", "Weekly, Thu 06:00"],
      ["Creative fatigue", "Daily 06:00"],
      ["Customer voice to copy", "Monthly"],
      ["Lifecycle gaps", "Weekly, Fri 06:00"],
      ["Budget pacing and anomalies", "Hourly"],
      ["Incrementality plan", "Quarterly"],
      ["Competitor ads", "Weekly, Mon 07:00"],
      ["Marketplace ads", "Daily 06:30"],
      ["Stock cover", "Daily 07:00"],
      ["Lead truth", "Weekly, Mon 06:00"],
    ]);
  });

  it("shows any other schedule as its cron pattern", () => {
    expect(scheduleLabel("*/15 * * * *")).toBe("*/15 * * * *");
    expect(scheduleLabel("0 6 * * 1-5")).toBe("0 6 * * 1-5");
    expect(scheduleLabel("30 9 * * 0")).toBe("Weekly, Sun 09:30");
  });

  it("formats agent cost in dollars with cents", () => {
    expect(formatUsdMicros(0)).toBe("$0.00");
    expect(formatUsdMicros(1_240_000)).toBe("$1.24");
    expect(formatUsdMicros(12_345_678_900)).toBe("$12,345.68");
  });

  it("shows sync and run times in the client's time zone", () => {
    const instant = new Date("2026-12-04T05:30:00Z");
    expect(shortDateTime(instant, "Asia/Kolkata", instant)).toBe("4 Dec, 11:00");
    expect(shortDate(new Date("2026-12-01T20:00:00Z"), "Asia/Kolkata", instant)).toBe("2 Dec");
    expect(shortDateTime(new Date("2025-12-31T18:00:00Z"), "Asia/Kolkata", instant)).toBe("31 Dec 2025, 23:30");
  });

  it("accepts a connection with a trimmed account reference and refuses an empty or oversized one", () => {
    expect(connectionRequestSchema.parse({ kind: "shopify", externalRef: "  a.myshopify.com " }).externalRef).toBe(
      "a.myshopify.com",
    );
    expect(connectionRequestSchema.safeParse({ kind: "shopify", externalRef: " " }).success).toBe(false);
    expect(connectionRequestSchema.safeParse({ kind: "shopify", externalRef: "x".repeat(200) }).success).toBe(false);
    expect(connectionRequestSchema.safeParse({ kind: "amazon", externalRef: "x" }).success).toBe(false);
    expect(connectionRequestSchema.safeParse({ kind: "shopify", externalRef: "a\u0000b" }).success).toBe(false);
    expect(runRequestSchema.safeParse({ checks: [] }).success).toBe(false);
    expect(runRequestSchema.parse({}).checks).toBeUndefined();
  });
});

const redisUrl = process.env["REDIS_URL"];
const at = new Date("2026-12-04T06:30:20Z");

describe("run now without a queue answer", () => {
  it("reports the outcome as unconfirmed when the queue errors, since the jobs may have landed", async () => {
    const refusing = { addBulk: () => Promise.reject(new Error("connection refused")) };
    expect(await queueRuns(refusing, { clientId: "demo_home_textiles", checks: ["revenue_truth"], at })).toBe(
      "unconfirmed",
    );
  });
});

describe.skipIf(redisUrl === undefined || redisUrl === "")("run now on the agents queue", () => {
  let queue: Queue;

  beforeAll(() => {
    queue = new Queue(`agents-test-${randomBytes(4).toString("hex")}`, {
      connection: { url: redisUrl ?? "" },
      prefix: "citeladder-test",
    });
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await queue.close();
  });

  it("enqueues one agent_run job per check, once per minute", async () => {
    const request = { clientId: "demo_home_textiles", checks: ["revenue_truth", "feed_audit"] as const, at };
    expect(await queueRuns(queue, request)).toBe("queued");
    expect(await queueRuns(queue, { ...request, at: new Date("2026-12-04T06:30:50Z") })).toBe("queued");
    const job = await queue.getJob(manualRunJobId({ clientId: request.clientId, checkKey: "revenue_truth", at }));
    expect(job?.name).toBe(AGENT_RUN_JOB);
    expect(job?.data).toEqual({ clientId: "demo_home_textiles", checkKey: "revenue_truth" });
    expect(await queue.getJobCounts("wait")).toEqual({ wait: 2 });
  });
});

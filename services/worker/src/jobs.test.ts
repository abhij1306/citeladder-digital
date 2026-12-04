import { createLogger } from "@citeladder/core";
import { cleanSchemaName } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { QueueEvents, type Queue, type Worker } from "bullmq";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { JobName } from "./jobs.ts";
import {
  chainedJobId,
  closeAll,
  createQueues,
  createWorkers,
  queueFor,
  type Queues,
  type QueueSettings,
} from "./queues.ts";
import { SCHEDULES, syncSchedules } from "./schedules.ts";
import { createDemoClient, demoDeps, type DemoClient } from "./test-support.ts";

const adminUrl = testDatabaseUrl();
const redisUrl = process.env["REDIS_URL"];
const WAIT_MS = 120_000;

const logLineSchema = z.object({ message: z.string(), job: z.string().optional() }).passthrough();
const countSchema = z.object({ count: z.coerce.number().int() });

describe.skipIf(adminUrl === undefined || redisUrl === undefined)("worker jobs on BullMQ", () => {
  let demo: DemoClient;
  let settings: QueueSettings;
  let queues: Queues;
  let workers: readonly Worker[];
  let events: Readonly<Record<string, QueueEvents>>;
  const lines: z.infer<typeof logLineSchema>[] = [];

  async function finished(queue: Queue, jobId: string): Promise<unknown> {
    const deadline = Date.now() + WAIT_MS;
    const find = async (): Promise<unknown> => {
      const job = await queue.getJob(jobId);
      if (job !== undefined) return job.waitUntilFinished(events[queue.name] ?? new QueueEvents(queue.name), WAIT_MS);
      if (Date.now() > deadline) throw new Error(`job ${jobId} never appeared`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      return find();
    };
    return find();
  }

  async function run(name: JobName, tag: string): Promise<unknown> {
    const jobId = `${name}--${demo.clientId}--${tag}`;
    await queueFor(queues, name).add(name, { clientId: demo.clientId }, { jobId });
    return finished(queueFor(queues, name), jobId);
  }

  async function chainAfter(name: JobName, tag: string): Promise<unknown> {
    const refresh = chainedJobId("refresh", {
      clientId: demo.clientId,
      after: `${name}--${demo.clientId}--${tag}`,
      rematchAll: false,
    });
    await finished(queues.pipeline, refresh);
    return finished(
      queues.pipeline,
      chainedJobId("match_orders", { clientId: demo.clientId, after: refresh, rematchAll: false }),
    );
  }

  async function count(query: string): Promise<number> {
    const [row] = await demo.database.db.execute(sql.raw(query.replaceAll("c_x", cleanSchemaName(demo.clientId))));
    return countSchema.parse(row).count;
  }

  beforeAll(async () => {
    demo = await createDemoClient(adminUrl ?? "");
    settings = {
      connection: { url: redisUrl ?? "", maxRetriesPerRequest: null },
      prefix: `test_${demo.database.prefix}`,
      attempts: 1,
      backoffMs: 10,
    };
    queues = createQueues(settings);
    const logger = createLogger("worker-test", (line) => {
      lines.push(logLineSchema.parse(JSON.parse(line)));
    });
    workers = createWorkers(settings, { ...demoDeps(demo), logger }, queues);
    events = Object.fromEntries(
      Object.values(queues).map((queue) => [
        queue.name,
        new QueueEvents(queue.name, { connection: settings.connection, prefix: settings.prefix }),
      ]),
    );
    await Promise.all(Object.values(events).map((entry) => entry.waitUntilReady()));
  }, WAIT_MS);

  afterAll(async () => {
    await closeAll(workers);
    await closeAll(Object.values(events));
    await Promise.all(Object.values(queues).map((queue) => queue.obliterate({ force: true })));
    await closeAll(Object.values(queues));
    await demo.database.close();
  });

  it("schedules each client's jobs in its time zone and removes schedules of archived clients", async () => {
    await syncSchedules(queues, [{ id: demo.clientId, timezone: "Asia/Kolkata" }]);
    const schedulers = (await Promise.all(Object.values(queues).map((queue) => queue.getJobSchedulers()))).flat();
    expect(
      schedulers
        .map((entry) => ({ key: entry.key, pattern: entry.pattern, tz: entry.tz }))
        .toSorted((a, b) => a.key.localeCompare(b.key)),
    ).toEqual(
      SCHEDULES.map((schedule) => ({
        key: `${schedule.job}--${demo.clientId}`,
        pattern: schedule.pattern,
        tz: "Asia/Kolkata",
      })).toSorted((a, b) => a.key.localeCompare(b.key)),
    );
    await syncSchedules(queues, []);
    const left = await Promise.all(Object.values(queues).map((queue) => queue.getJobSchedulersCount()));
    expect(left).toEqual([0, 0]);
  });

  it(
    "ingests, refreshes and matches the demo client through the queues, idempotently",
    async () => {
      await run("pull_engines", "first");
      await run("ingest_shopify", "first");
      await run("ingest_ads", "first");
      await Promise.all([chainAfter("ingest_shopify", "first"), chainAfter("ingest_ads", "first")]);

      const novemberMatched = `select count(*) from c_x.order_attribution a join c_x.period_orders('2026-11-01', '2026-12-01') p using (order_id) where a.method <> 'none'`;
      const before = { orders: await count("select count(*) from c_x.orders"), matched: await count(novemberMatched) };
      expect(before).toEqual({ orders: 3_468, matched: 214 });

      await run("ingest_shopify", "again");
      await expect(chainAfter("ingest_shopify", "again")).resolves.toMatchObject({ excluded: expect.any(Number) });
      expect({ orders: await count("select count(*) from c_x.orders"), matched: await count(novemberMatched) }).toEqual(
        before,
      );

      const logged = (message: string) =>
        new Set(lines.filter((line) => line.message === message).map((line) => line.job));
      expect(logged("job started")).toEqual(
        new Set(["pull_engines", "ingest_shopify", "ingest_ads", "refresh", "match_orders"]),
      );
      expect(logged("job finished")).toEqual(logged("job started"));
      expect(lines.find((line) => line.message === "job finished" && line.job === "match_orders")).toMatchObject({
        scanned: expect.any(Number),
        attributed: expect.any(Number),
      });
    },
    WAIT_MS * 2,
  );
});

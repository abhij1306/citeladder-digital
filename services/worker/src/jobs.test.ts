import { createLogger, LIMITS } from "@citeladder/core";
import { cleanSchemaName, clientObjects } from "@citeladder/db";
import { testDatabaseUrl } from "@citeladder/db/testing";
import { QueueEvents, UnrecoverableError, Worker, type Queue } from "bullmq";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { runJob, type ChainInput, type JobName } from "./jobs.ts";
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

  it("schedules each client's jobs and enabled checks in IST and removes schedules of archived clients", async () => {
    const moved = `pull_competitor_ads--${demo.clientId}`;
    await queues.ingest.upsertJobScheduler(moved, { pattern: "30 3 * * *" }, { name: "pull_competitor_ads" });
    const synced = await syncSchedules(queues, [
      {
        id: demo.clientId,
        checks: [
          { checkKey: "revenue_truth", scheduleCron: "0 6 * * 1" },
          { checkKey: "feed_audit", scheduleCron: "every wednesday" },
        ],
      },
    ]);
    expect(synced.rejected).toEqual([`agent_run--${demo.clientId}--feed_audit (every wednesday)`]);
    const schedulers = (await Promise.all(Object.values(queues).map((queue) => queue.getJobSchedulers()))).flat();
    expect(
      schedulers
        .map((entry) => ({ key: entry.key, pattern: entry.pattern, tz: entry.tz }))
        .toSorted((a, b) => a.key.localeCompare(b.key)),
    ).toEqual(
      [
        ...SCHEDULES.map((schedule) => ({
          key: `${schedule.job}--${demo.clientId}`,
          pattern: schedule.pattern,
          tz: "Asia/Kolkata",
        })),
        { key: `agent_run--${demo.clientId}--revenue_truth`, pattern: "0 6 * * 1", tz: "Asia/Kolkata" },
      ].toSorted((a, b) => a.key.localeCompare(b.key)),
    );
    const [scheduled] = await queues.agents.getJobSchedulers();
    expect(scheduled?.template?.data).toEqual({ clientId: demo.clientId, checkKey: "revenue_truth" });
    await syncSchedules(queues, []);
    const left = await Promise.all(Object.values(queues).map((queue) => queue.getJobSchedulersCount()));
    expect(left).toEqual([0, 0, 0, 0, 0, 0]);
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
        new Set([
          "pull_engines",
          "ingest_shopify",
          "ingest_ads",
          "refresh",
          "match_orders",
          "update_segments",
          "attribute_flows",
        ]),
      );
      expect(logged("job finished")).toEqual(logged("job started"));
      expect(lines.find((line) => line.message === "job finished" && line.job === "match_orders")).toMatchObject({
        scanned: expect.any(Number),
        attributed: expect.any(Number),
      });
    },
    WAIT_MS * 2,
  );

  it(
    "re-matches every order when a refresh is retried, since a failed attempt may already have stored new campaigns",
    async () => {
      const chained: ChainInput[] = [];
      const deps = {
        ...demoDeps(demo),
        enqueue: (name: JobName, input: ChainInput) => {
          if (name === "match_orders") chained.push(input);
          return Promise.resolve();
        },
        followUp: () => Promise.resolve(),
      };
      const payload = { clientId: demo.clientId };
      await runJob(deps, { name: "refresh", id: "refresh-first-attempt", payload, retried: false });
      await runJob(deps, { name: "refresh", id: "refresh-retried", payload, retried: true });
      expect(chained.map((input) => input.rematchAll)).toEqual([false, true]);
    },
    WAIT_MS,
  );

  it(
    "refreshes when a raw batch holds two versions of the same order",
    async () => {
      const raw = `"${clientObjects(demo.clientId).rawSchema}".shopify_raw__stream_orders`;
      await demo.database.db.execute(
        sql.raw(`insert into ${raw} (_airbyte_raw_id, _airbyte_extracted_at, _airbyte_loaded_at, _airbyte_data, _airbyte_generation_id)
        select _airbyte_raw_id || '0', now(), now(), _airbyte_data || '{"financial_status": "refunded"}'::jsonb, 1
        from ${raw} order by _airbyte_raw_id limit 1`),
      );
      const orders = await count("select count(*) from c_x.orders");
      const deps = { ...demoDeps(demo), enqueue: () => Promise.resolve(), followUp: () => Promise.resolve() };
      await expect(
        runJob(deps, {
          name: "refresh",
          id: "refresh-duplicate",
          payload: { clientId: demo.clientId },
          retried: false,
        }),
      ).resolves.toMatchObject({ orders: 1, products: 0, contacts: 0, metaAdDays: 0, googleAdDays: 0 });
      expect(await count("select count(*) from c_x.orders")).toBe(orders);
    },
    WAIT_MS,
  );

  it("stores a short reason for a failed bulk write and keeps unrecoverable failures unrecoverable", async () => {
    const failing = (error: Error) => ({
      ...demoDeps(demo),
      ingestor: { ingest: () => Promise.reject(error) },
      enqueue: () => Promise.resolve(),
      followUp: () => Promise.resolve(),
    });
    const run = {
      name: "ingest_shopify",
      id: "failing",
      payload: { clientId: demo.clientId },
      retried: false,
    } as const;
    const query = `Failed query: ${"$1, ".repeat(50_000)}`;
    const stored = await runJob(failing(new Error(query, { cause: new Error("deadlock detected") })), run).catch(
      (error: unknown) => error,
    );
    expect(stored).toMatchObject({ message: "deadlock detected" });
    expect(String(stored instanceof Error ? stored.stack : "").length).toBeLessThan(5_000);
    const fatal = await runJob(failing(new UnrecoverableError(query)), run).catch((error: unknown) => error);
    expect(fatal).toBeInstanceOf(UnrecoverableError);
    expect(fatal instanceof Error ? fatal.message.length : 0).toBe(LIMITS.errorChars);
  });

  it(
    "treats a refresh recovered from a killed worker as retried",
    async () => {
      const lost = new Worker("pipeline", null, {
        connection: settings.connection,
        prefix: settings.prefix,
        lockDuration: 200,
        stalledInterval: 100,
        skipLockRenewal: true,
      });
      await queues.pipeline.pause();
      await Promise.all(workers.filter((worker) => worker.name === "pipeline").map((worker) => worker.pause()));
      await queues.pipeline.resume();
      const jobId = `refresh--${demo.clientId}--killed`;
      await queues.pipeline.add("refresh", { clientId: demo.clientId }, { jobId });
      expect((await lost.getNextJob("killed-worker"))?.id).toBe(jobId);
      await lost.startStalledCheckTimer();
      const recovered = async (): Promise<void> => {
        if ((await queues.pipeline.getJobState(jobId)) === "waiting") return;
        await new Promise((resolve) => setTimeout(resolve, 50));
        await recovered();
      };
      await recovered();
      await lost.close();
      workers.filter((worker) => worker.name === "pipeline").forEach((worker) => worker.resume());
      await expect(finished(queues.pipeline, jobId)).resolves.toMatchObject({ rematchAll: "true" });
    },
    WAIT_MS,
  );
});

import type { CheckKey } from "@citeladder/core";
import type { JobName } from "./jobs.ts";
import { queueFor, QUEUE_NAMES, type Queues } from "./queues.ts";

export const SCHEDULE_TIME_ZONE = "Asia/Kolkata";

export type Schedule = { readonly job: JobName; readonly pattern: string };

export const SCHEDULES: readonly Schedule[] = [
  { job: "ingest_shopify", pattern: "5 * * * *" },
  { job: "ingest_ads", pattern: "0 4 * * *" },
  { job: "pull_engines", pattern: "20 * * * *" },
  { job: "pull_citeladder", pattern: "0 5 * * 1" },
  { job: "check_connections", pattern: "35 * * * *" },
  { job: "pull_competitor_ads", pattern: "30 3 * * *" },
  { job: "update_segments", pattern: "45 * * * *" },
  { job: "actions_sweep", pattern: "*/5 * * * *" },
  { job: "ingest_amazon_sp", pattern: "10 * * * *" },
  { job: "evaluate_alerts", pattern: "50 8-21 * * *" },
  { job: "daily_summary", pattern: "0 9 * * *" },
  { job: "pull_ga4", pattern: "30 4 * * *" },
];

export type ScheduledCheck = { readonly checkKey: CheckKey; readonly scheduleCron: string };
export type ScheduledClient = {
  readonly id: string;
  readonly checks: readonly ScheduledCheck[];
};

type Wanted = {
  readonly id: string;
  readonly job: JobName;
  readonly pattern: string;
  readonly timezone: string;
  readonly data: Readonly<Record<string, string>>;
};

export function schedulerId(job: JobName, clientId: string): string {
  return `${job}--${clientId}`;
}

export function checkSchedulerId(clientId: string, checkKey: CheckKey): string {
  return `agent_run--${clientId}--${checkKey}`;
}

function wantedFor(client: ScheduledClient): Wanted[] {
  const ingestion = SCHEDULES.map((schedule) => ({
    id: schedulerId(schedule.job, client.id),
    job: schedule.job,
    pattern: schedule.pattern,
    timezone: SCHEDULE_TIME_ZONE,
    data: { clientId: client.id },
  }));
  const checks = client.checks.map((check) => ({
    id: checkSchedulerId(client.id, check.checkKey),
    job: "agent_run" as const,
    pattern: check.scheduleCron,
    timezone: SCHEDULE_TIME_ZONE,
    data: { clientId: client.id, checkKey: check.checkKey },
  }));
  return [...ingestion, ...checks];
}

export type ScheduleSync = { readonly scheduled: number; readonly rejected: readonly string[] };

export async function syncSchedules(queues: Queues, clients: readonly ScheduledClient[]): Promise<ScheduleSync> {
  const wanted = clients.flatMap(wantedFor);
  const keep = new Set(wanted.map((entry) => `${queueFor(queues, entry.job).name}:${entry.id}`));
  const upserts = await Promise.allSettled(
    wanted.map((entry) =>
      queueFor(queues, entry.job).upsertJobScheduler(
        entry.id,
        { pattern: entry.pattern, tz: entry.timezone },
        { name: entry.job, data: entry.data },
      ),
    ),
  );
  const existing = await Promise.all(
    QUEUE_NAMES.map(async (name) => ({ queue: queues[name], schedulers: await queues[name].getJobSchedulers() })),
  );
  await Promise.all(
    existing.flatMap(({ queue, schedulers }) =>
      schedulers.flatMap((scheduler) =>
        keep.has(`${queue.name}:${scheduler.key}`) ? [] : [queue.removeJobScheduler(scheduler.key)],
      ),
    ),
  );
  const rejected = wanted.flatMap((entry, index) =>
    upserts[index]?.status === "rejected" ? [`${entry.id} (${entry.pattern})`] : [],
  );
  return { scheduled: wanted.length - rejected.length, rejected };
}

import type { JobName } from "./jobs.ts";
import { queueFor, QUEUE_NAMES, type Queues } from "./queues.ts";

export type Schedule = { readonly job: JobName; readonly pattern: string };

export const SCHEDULES: readonly Schedule[] = [
  { job: "ingest_shopify", pattern: "5 * * * *" },
  { job: "ingest_ads", pattern: "0 4 * * *" },
  { job: "pull_engines", pattern: "20 * * * *" },
];

export type ScheduledClient = { readonly id: string; readonly timezone: string };

export function schedulerId(job: JobName, clientId: string): string {
  return `${job}--${clientId}`;
}

export async function syncSchedules(queues: Queues, clients: readonly ScheduledClient[]): Promise<number> {
  const wanted = clients.flatMap((client) =>
    SCHEDULES.map((schedule) => ({ ...schedule, client, id: schedulerId(schedule.job, client.id) })),
  );
  const keep = new Set(wanted.map((entry) => entry.id));
  await Promise.all(
    wanted.map((entry) =>
      queueFor(queues, entry.job).upsertJobScheduler(
        entry.id,
        { pattern: entry.pattern, tz: entry.client.timezone },
        { name: entry.job, data: { clientId: entry.client.id } },
      ),
    ),
  );
  const existing = await Promise.all(
    QUEUE_NAMES.map(async (name) => ({ queue: queues[name], schedulers: await queues[name].getJobSchedulers() })),
  );
  await Promise.all(
    existing.flatMap(({ queue, schedulers }) =>
      schedulers.flatMap((scheduler) => (keep.has(scheduler.key) ? [] : [queue.removeJobScheduler(scheduler.key)])),
    ),
  );
  return wanted.length;
}

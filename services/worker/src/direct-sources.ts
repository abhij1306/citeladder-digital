import { randomUUID } from "node:crypto";
import {
  describeError,
  directSourceJobSchema,
  LIMITS,
  sourceOfKind,
  testPassed,
  type DirectSource,
  type DirectSourceJob,
} from "@citeladder/core";
import {
  directSource,
  directSourcesOf,
  recordConnectionCheck,
  type Database,
  type DirectSourceRow,
} from "@citeladder/db";
import {
  firstFailure,
  pullDirectSource,
  SOURCE_NAMES,
  SourceAccessError,
  TARGET_SOURCES,
  targetOf,
  testDirectSource,
  type DirectDeps,
  type IngestTarget,
} from "@citeladder/ingest";
import { UnrecoverableError } from "bullmq";
import { z } from "zod";
import { clientTimeZone } from "./clients.ts";
import type { JobCounts, JobDeps } from "./jobs.ts";
import type { ConnectionProbe } from "./writers/connections.ts";

export type DirectSources = {
  readonly access: DirectDeps;
  readonly seededOnly: (clientId: string) => boolean;
};

export type DirectJobDeps = Pick<JobDeps, "db" | "direct" | "tracking" | "enqueue" | "followUp" | "now">;

export const pullSourceJobSchema = directSourceJobSchema.extend({
  root: z.string().min(1),
  part: z.number().int().nonnegative(),
});
export type PullSourceJob = z.infer<typeof pullSourceJobSchema>;

const HOUR_MS = 3_600_000;
const STALLED_MS = 2 * HOUR_MS;
const LATE_MS = 48 * HOUR_MS;

function refusalFor(deps: Pick<JobDeps, "direct" | "tracking">, job: DirectSourceJob): string | null {
  if (deps.direct === null) return "This worker does not load accounts";
  if (deps.direct.seededOnly(job.clientId)) return "This is the sample client, so its data is not loaded from accounts";
  const airbyte =
    deps.tracking.kind === "airbyte" &&
    deps.tracking.syncs.loads({ clientId: job.clientId, target: targetOf(job.source) });
  return airbyte
    ? `Airbyte already loads this client's ${targetOf(job.source) === "ads" ? "ad accounts" : "store"}. Remove it from AIRBYTE_CONNECTIONS to load from here`
    : null;
}

function pullFollowUp(job: PullSourceJob, delayMs: number) {
  return {
    name: "pull_source" as const,
    jobId: ["pull_source", job.clientId, job.source, job.root, String(job.part)].join("--"),
    delayMs,
    payload: job,
  };
}

function pulling(row: DirectSourceRow, now: Date): boolean {
  return (
    row.pullState === "running" && row.progressAt !== null && now.getTime() - row.progressAt.getTime() < STALLED_MS
  );
}

export async function startDirectPulls(
  deps: JobDeps,
  run: { readonly id: string; readonly clientId: string; readonly target: IngestTarget },
): Promise<JobCounts | null> {
  const { clientId, target } = run;
  const rows = (await directSourcesOf(deps.db, clientId)).filter(
    (row) => TARGET_SOURCES[target].includes(row.source) && refusalFor(deps, row) === null,
  );
  if (rows.length === 0) return null;
  const root = run.id.replaceAll(":", "-");
  const starts = await Promise.all(
    rows.map(async (row): Promise<[string, string]> => {
      const { source } = row;
      if (row.test === null || !testPassed(row.test)) {
        await deps.followUp({
          name: "test_source",
          jobId: ["test_source", clientId, source, root].join("--"),
          payload: { clientId, source },
        });
        return [source, "testing"];
      }
      if (pulling(row, new Date())) return [source, "already loading"];
      await deps.followUp(pullFollowUp({ clientId, source, root, part: 0 }, 0));
      return [source, "started"];
    }),
  );
  return Object.fromEntries(starts);
}

async function recordState(
  deps: Pick<JobDeps, "db">,
  row: DirectSourceRow,
  outcome: { readonly error: string | null; readonly syncedAt: Date | null },
): Promise<void> {
  const working = outcome.syncedAt === null && row.pulledAt === null ? "off" : "healthy";
  await recordConnectionCheck(deps.db, {
    clientId: row.clientId,
    id: row.connectionId,
    state: outcome.error === null ? working : "attention",
    ...outcome,
  });
}

export async function testSource(
  deps: DirectJobDeps,
  run: { readonly id: string; readonly job: DirectSourceJob },
): Promise<JobCounts> {
  const { clientId, source } = run.job;
  if (deps.direct === null) return { skipped: "this worker does not load accounts" };
  const outcome = await testDirectSource(deps.direct.access, {
    clientId,
    source,
    timeZone: await clientTimeZone(deps.db, clientId),
    refusal: refusalFor(deps, run.job),
  });
  if (outcome.kind !== "tested") return { skipped: outcome.kind };
  const row = await directSource(deps.db, run.job);
  if (row === null) return { skipped: "missing" };
  const error = firstFailure(outcome.test);
  await recordState(deps, row, { error, syncedAt: null });
  if (error !== null) return { test: "failed" };
  await deps.followUp(pullFollowUp({ clientId, source, root: run.id, part: 0 }, 0));
  return { test: "passed" };
}

export async function pullSource(
  deps: DirectJobDeps,
  run: { readonly id: string; readonly payload: unknown; readonly retried: boolean },
): Promise<JobCounts> {
  const job = pullSourceJobSchema.parse(run.payload);
  const { clientId, source } = job;
  const refusal = refusalFor(deps, job);
  const row = await directSource(deps.db, job);
  if (deps.direct === null || row === null || refusal !== null) return { skipped: refusal ?? "not connected" };
  const refresh = (after: string) => deps.enqueue("refresh", { clientId, after, rematchAll: false });
  let saved = 0;
  const refreshSaved = () => (saved > 0 ? refresh([run.id, "partial", randomUUID()].join("-")) : Promise.resolve());
  const { access } = deps.direct;
  try {
    const outcome = await pullDirectSource(access, {
      clientId,
      source,
      holder: run.id,
      timeZone: await clientTimeZone(deps.db, clientId),
      onAdded: (added) => {
        saved += added;
      },
    });
    if (outcome.kind === "skipped") {
      await refreshSaved();
      return { skipped: outcome.reason };
    }
    if (outcome.added > 0 || run.retried) await refresh(run.id);
    saved = 0;
    if (outcome.kind === "done") {
      await recordState(deps, row, { error: null, syncedAt: deps.now() });
      return { added: outcome.added };
    }
    if (job.part + 1 >= LIMITS.directPullContinuations) {
      throw new UnrecoverableError(`${SOURCE_NAMES[source]} is still loading after ${job.part + 1} parts`);
    }
    await deps.followUp(pullFollowUp({ ...job, part: job.part + 1 }, outcome.waitMs));
    return { added: outcome.added, next: job.part + 1 };
  } catch (error) {
    await refreshSaved();
    const refused = error instanceof SourceAccessError;
    if (refused || run.retried) await recordState(deps, row, { error: describeError(error), syncedAt: null });
    throw refused ? new UnrecoverableError(describeError(error)) : error;
  }
}

export function directProbe(
  deps: Pick<JobDeps, "now"> & { readonly db: Database; readonly probe: ConnectionProbe },
): ConnectionProbe {
  return async (target) => {
    const source: DirectSource | undefined = sourceOfKind(target.kind);
    const row = source === undefined ? null : await directSource(deps.db, { clientId: target.clientId, source });
    if (source === undefined || row?.account !== target.externalRef) return deps.probe(target);
    const name = SOURCE_NAMES[source];
    const failure = row.test === null ? null : firstFailure(row.test);
    if (failure !== null) return { kind: "down", reason: failure };
    if (row.pullState === "failed") return { kind: "down", reason: row.pullNote ?? `${name} did not load` };
    if (row.pulledAt === null) return { kind: "unchecked", reason: `${name} has not finished its first load` };
    if (deps.now().getTime() - row.pulledAt.getTime() > LATE_MS) {
      return { kind: "down", reason: `${name} last loaded ${row.pulledAt.toISOString().slice(0, 10)}` };
    }
    return { kind: "fresh", detail: `${name} loaded`, dataAt: row.pulledAt };
  };
}

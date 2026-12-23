import type { AirbyteClient, AirbyteConnections, AirbyteJobStatus } from "./airbyte.ts";
import type { IngestRequest } from "./ingestor.ts";

export type SyncRun = { readonly connectionId: string; readonly jobId: string };
export type SyncRunStatus = SyncRun & { readonly status: AirbyteJobStatus };

export type SyncStart =
  | { readonly kind: "started"; readonly runs: readonly SyncRun[]; readonly notStarted: readonly string[] }
  | { readonly kind: "skipped"; readonly reason: string };

export type SyncStatus =
  | { readonly kind: "running"; readonly runs: readonly SyncRunStatus[] }
  | { readonly kind: "succeeded"; readonly runs: readonly SyncRunStatus[] }
  | { readonly kind: "failed"; readonly runs: readonly SyncRunStatus[]; readonly failed: readonly SyncRunStatus[] };

export type AirbyteSyncs = {
  readonly loads: (request: IngestRequest) => boolean;
  readonly start: (request: IngestRequest) => Promise<SyncStart>;
  readonly status: (runs: readonly SyncRun[]) => Promise<SyncStatus>;
};

const FAILED = new Set<AirbyteJobStatus>(["failed", "cancelled"]);

export function summarizeSyncs(runs: readonly SyncRunStatus[]): SyncStatus {
  const failed = runs.filter((run) => FAILED.has(run.status));
  if (failed.length > 0) return { kind: "failed", runs, failed };
  if (runs.every((run) => run.status === "succeeded")) return { kind: "succeeded", runs };
  return { kind: "running", runs };
}

export function createAirbyteSyncs(client: AirbyteClient, connections: AirbyteConnections): AirbyteSyncs {
  return {
    loads: ({ clientId, target }) => (connections[clientId]?.[target] ?? []).length > 0,
    start: async ({ clientId, target }) => {
      const ids = connections[clientId]?.[target] ?? [];
      if (ids.length === 0) return { kind: "skipped", reason: `no Airbyte connection for ${target}` };
      const settled = await Promise.allSettled(
        ids.map(async (connectionId) => ({ connectionId, jobId: (await client.triggerSync(connectionId)).jobId })),
      );
      const runs = settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []));
      const firstError = settled.find((result) => result.status === "rejected");
      if (runs.length === 0 && firstError !== undefined) throw firstError.reason;
      const notStarted = ids.filter((id) => !runs.some((run) => run.connectionId === id));
      return { kind: "started", runs, notStarted };
    },
    status: async (runs) => {
      if (runs.length === 0) throw new RangeError("no Airbyte sync runs to check");
      const statuses = await Promise.all(
        runs.map(async (run) => ({ ...run, status: (await client.getJob(run.jobId)).status })),
      );
      return summarizeSyncs(statuses);
    },
  };
}

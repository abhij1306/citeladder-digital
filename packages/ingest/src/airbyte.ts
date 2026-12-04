import { z } from "zod";
import { DEFAULT_RETRY, fetchWithRetry, HttpError, type Fetch, type RetryPolicy } from "./http.ts";
import { INGEST_TARGETS, type Ingestor } from "./ingestor.ts";

export const airbyteConnectionsSchema = z.record(
  z.string(),
  z.partialRecord(z.enum(INGEST_TARGETS), z.array(z.uuid()).min(1)),
);
export type AirbyteConnections = z.infer<typeof airbyteConnectionsSchema>;

export const AIRBYTE_JOB_STATUSES = ["pending", "running", "incomplete", "failed", "succeeded", "cancelled"] as const;
export type AirbyteJobStatus = (typeof AIRBYTE_JOB_STATUSES)[number];

const jobSchema = z.object({
  jobId: z.union([z.number().int(), z.string().regex(/^\d+$/)]).transform(String),
  status: z.enum(AIRBYTE_JOB_STATUSES),
  connectionId: z.string().optional(),
});
const jobListSchema = z.object({ data: z.array(jobSchema) });
const tokenSchema = z.object({ access_token: z.string().min(1), expires_in: z.number().positive().default(180) });
const TOKEN_MARGIN_MS = 30_000;

export type AirbyteJob = z.infer<typeof jobSchema>;

export type AirbyteSettings = {
  readonly apiBase: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly fetch: Fetch;
  readonly retry: RetryPolicy;
  readonly pollMs: number;
  readonly timeoutMs: number;
  readonly requestTimeoutMs: number;
};

export class AirbyteSyncError extends Error {
  readonly job: AirbyteJob;

  constructor(job: AirbyteJob) {
    super(`Airbyte job ${job.jobId} ended ${job.status}`);
    this.name = "AirbyteSyncError";
    this.job = job;
  }
}

export type AirbyteClient = {
  readonly triggerSync: (connectionId: string) => Promise<AirbyteJob>;
  readonly getJob: (jobId: string) => Promise<AirbyteJob>;
  readonly waitForJob: (jobId: string) => Promise<AirbyteJob>;
  readonly getJson: (path: string) => Promise<unknown>;
  readonly sendJson: (path: string, method: "POST" | "PATCH", body: unknown) => Promise<unknown>;
};

const TERMINAL = new Set<AirbyteJobStatus>(["failed", "succeeded", "cancelled"]);
const CONFLICT = 409;
const ACTIVE_JOB_SCAN = 5;

function withoutTrailingSlashes(url: string): string {
  let end = url.length;
  while (end > 0 && url.charAt(end - 1) === "/") end -= 1;
  return url.slice(0, end);
}

export function createAirbyteClient(settings: AirbyteSettings): AirbyteClient {
  const base = withoutTrailingSlashes(settings.apiBase);

  async function call(path: string, init: RequestInit, conflictOk = false): Promise<Response> {
    const url = `${base}${path}`;
    const response = await fetchWithRetry(
      settings.fetch,
      { url, init: { ...init, signal: AbortSignal.timeout(settings.requestTimeoutMs) } },
      settings.retry,
    );
    if (response.ok || (conflictOk && response.status === CONFLICT)) return response;
    await response.body?.cancel();
    throw new HttpError(response.status, url);
  }

  let cached: { readonly value: string; readonly until: number } | undefined;

  async function token(): Promise<string> {
    if (cached !== undefined && cached.until > Date.now()) return cached.value;
    const response = await call("/applications/token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        client_id: settings.clientId,
        client_secret: settings.clientSecret,
        "grant-type": "client_credentials",
      }),
    });
    const parsed = tokenSchema.parse(await response.json());
    cached = { value: parsed.access_token, until: Date.now() + parsed.expires_in * 1_000 - TOKEN_MARGIN_MS };
    return parsed.access_token;
  }

  async function authed(path: string, init: RequestInit = {}, conflictOk = false): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${await token()}`);
    headers.set("content-type", "application/json");
    return call(path, { ...init, headers }, conflictOk);
  }

  async function activeJob(connectionId: string): Promise<AirbyteJob | undefined> {
    const query = new URLSearchParams({
      connectionId,
      jobType: "sync",
      orderBy: "createdAt|DESC",
      limit: String(ACTIVE_JOB_SCAN),
    });
    const response = await authed(`/jobs?${query.toString()}`);
    return jobListSchema.parse(await response.json()).data.find((job) => !TERMINAL.has(job.status));
  }

  async function triggerSync(connectionId: string): Promise<AirbyteJob> {
    const response = await authed(
      "/jobs",
      { method: "POST", body: JSON.stringify({ connectionId, jobType: "sync" }) },
      true,
    );
    if (response.status !== CONFLICT) return jobSchema.parse(await response.json());
    await response.body?.cancel();
    const active = await activeJob(connectionId);
    if (active === undefined) throw new HttpError(CONFLICT, `${base}/jobs`);
    return active;
  }

  async function getJob(jobId: string): Promise<AirbyteJob> {
    const response = await authed(`/jobs/${encodeURIComponent(jobId)}`);
    return jobSchema.parse(await response.json());
  }

  async function waitForJob(jobId: string): Promise<AirbyteJob> {
    const deadline = Date.now() + settings.timeoutMs;
    const poll = async (): Promise<AirbyteJob> => {
      const job = await getJob(jobId);
      if (TERMINAL.has(job.status)) return job;
      if (Date.now() >= deadline)
        throw new Error(`Airbyte job ${jobId} still ${job.status} after ${settings.timeoutMs} ms`);
      await settings.retry.sleep(settings.pollMs);
      return poll();
    };
    return poll();
  }

  async function getJson(path: string): Promise<unknown> {
    const response = await authed(path);
    return response.json();
  }

  async function sendJson(path: string, method: "POST" | "PATCH", body: unknown): Promise<unknown> {
    const response = await authed(path, { method, body: JSON.stringify(body) });
    return response.json();
  }

  return { triggerSync, getJob, waitForJob, getJson, sendJson };
}

export function createAirbyteIngestor(client: AirbyteClient, connections: AirbyteConnections): Ingestor {
  return {
    ingest: async ({ clientId, target }) => {
      const ids = connections[clientId]?.[target] ?? [];
      if (ids.length === 0) return { kind: "skipped", reason: `no Airbyte connection for ${target}` };
      const jobs = await Promise.all(
        ids.map(async (connectionId) => {
          const started = await client.triggerSync(connectionId);
          const finished = await client.waitForJob(started.jobId);
          if (finished.status !== "succeeded") throw new AirbyteSyncError(finished);
          return finished.jobId;
        }),
      );
      return { kind: "synced", jobIds: jobs };
    },
  };
}

export function airbyteSettings(
  input: Pick<AirbyteSettings, "apiBase" | "clientId" | "clientSecret">,
): AirbyteSettings {
  return {
    ...input,
    fetch: (url, init) => fetch(url, init),
    retry: DEFAULT_RETRY,
    pollMs: 15_000,
    timeoutMs: 3_600_000,
    requestTimeoutMs: 60_000,
  };
}

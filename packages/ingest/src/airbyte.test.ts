import { describe, expect, it } from "vitest";
import { createAirbyteClient, createAirbyteIngestor, type AirbyteSettings } from "./airbyte.ts";
import { fetchWithRetry, MAX_RETRY_DELAY_MS } from "./http.ts";

type Call = { readonly method: string; readonly path: string; readonly body: unknown };
type Reply = { readonly status: number; readonly body?: unknown };

const BASE = "http://airbyte.test/api/public/v1";
const CONNECTION = "6f1c9a9e-4f53-4f5e-9b7f-0a5f0d7d8c11";

function fakeAirbyte(script: (call: Call, calls: readonly Call[]) => Reply) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init?: RequestInit): Promise<Response> => {
    const call = {
      method: init?.method ?? "GET",
      path: url.replace(BASE, ""),
      body: typeof init?.body === "string" ? JSON.parse(init.body) : null,
    };
    calls.push(call);
    const reply =
      call.path === "/applications/token" ? { status: 200, body: { access_token: "t0k" } } : script(call, calls);
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status });
  };
  const settings: AirbyteSettings = {
    apiBase: `${BASE}/`,
    clientId: "id",
    clientSecret: "secret",
    fetch: fetcher,
    retry: { attempts: 4, baseDelayMs: 1, sleep: () => Promise.resolve() },
    pollMs: 0,
    timeoutMs: 60_000,
    requestTimeoutMs: 5_000,
  };
  return { calls, client: createAirbyteClient(settings) };
}

function jobCalls(calls: readonly Call[]): string[] {
  return calls.filter((call) => call.path !== "/applications/token").map((call) => `${call.method} ${call.path}`);
}

describe("Airbyte client", () => {
  it("triggers a sync and polls until it succeeds", async () => {
    let polls = 0;
    const { calls, client } = fakeAirbyte((call) => {
      if (call.method === "POST") return { status: 200, body: { jobId: 41, status: "pending", jobType: "sync" } };
      polls += 1;
      return { status: 200, body: { jobId: 41, status: polls < 3 ? "running" : "succeeded" } };
    });
    const ingestor = createAirbyteIngestor(client, { demo: { shopify: [CONNECTION] } });
    await expect(ingestor.ingest({ clientId: "demo", target: "shopify" })).resolves.toEqual({
      kind: "synced",
      jobIds: ["41"],
    });
    expect(calls.find((call) => call.method === "POST" && call.path === "/jobs")?.body).toEqual({
      connectionId: CONNECTION,
      jobType: "sync",
    });
    expect(jobCalls(calls)).toEqual(["POST /jobs", "GET /jobs/41", "GET /jobs/41", "GET /jobs/41"]);
    expect(calls.filter((call) => call.path === "/applications/token")).toHaveLength(1);
  });

  it("reuses the queued or running job when a sync is already in progress", async () => {
    const { calls, client } = fakeAirbyte((call) => {
      if (call.method === "POST") return { status: 409, body: { detail: "A sync is already running" } };
      if (call.path.startsWith("/jobs?")) {
        return {
          status: 200,
          body: {
            data: [
              { jobId: 8, status: "pending" },
              { jobId: 6, status: "succeeded" },
            ],
          },
        };
      }
      return { status: 200, body: { jobId: 8, status: "succeeded" } };
    });
    await expect(client.triggerSync(CONNECTION)).resolves.toMatchObject({ jobId: "8", status: "pending" });
    expect(jobCalls(calls)[1]).toContain(`connectionId=${CONNECTION}`);
  });

  it("treats a conflict anywhere but a sync start as an error", async () => {
    const { client } = fakeAirbyte(() => ({ status: 409, body: { detail: "conflict" } }));
    await expect(client.getJob("3")).rejects.toThrow("HTTP 409");
  });

  it("retries 429 and 5xx answers with backoff", async () => {
    const { calls, client } = fakeAirbyte((call, all) => {
      const attempts = all.filter((entry) => entry.path === call.path).length;
      if (attempts === 1) return { status: 429 };
      if (attempts === 2) return { status: 503 };
      return { status: 200, body: { jobId: 9, status: "succeeded" } };
    });
    await expect(client.getJob("9")).resolves.toMatchObject({ status: "succeeded" });
    expect(jobCalls(calls)).toEqual(["GET /jobs/9", "GET /jobs/9", "GET /jobs/9"]);
  });

  it("honours Retry-After up to a minute", async () => {
    const waits: number[] = [];
    let attempts = 0;
    const fetcher = async () => {
      attempts += 1;
      const headers = attempts === 1 ? { "retry-after": "3600" } : { "retry-after": "2" };
      return attempts < 3 ? new Response(null, { status: 429, headers }) : new Response("{}", { status: 200 });
    };
    const policy = { attempts: 4, baseDelayMs: 1, sleep: (ms: number) => Promise.resolve(void waits.push(ms)) };
    const response = await fetchWithRetry(fetcher, { url: `${BASE}/jobs/1`, init: {} }, policy);
    expect(response.status).toBe(200);
    expect(waits).toEqual([MAX_RETRY_DELAY_MS, 2_000]);
  });

  it("fails the ingest when the sync fails, and skips clients without a connection", async () => {
    const { client } = fakeAirbyte((call) =>
      call.method === "POST"
        ? { status: 200, body: { jobId: 5, status: "running" } }
        : { status: 200, body: { jobId: 5, status: "failed" } },
    );
    const ingestor = createAirbyteIngestor(client, { demo: { ads: [CONNECTION] } });
    await expect(ingestor.ingest({ clientId: "demo", target: "ads" })).rejects.toThrow("Airbyte job 5 ended failed");
    await expect(ingestor.ingest({ clientId: "demo", target: "shopify" })).resolves.toEqual({
      kind: "skipped",
      reason: "no Airbyte connection for shopify",
    });
  });

  it("gives up on a request that stalls and retries it", async () => {
    let attempts = 0;
    const fetcher = (_url: string, init?: RequestInit): Promise<Response> => {
      attempts += 1;
      if (attempts > 1) return Promise.resolve(new Response(JSON.stringify({ jobId: 4, status: "running" })));
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      });
    };
    const client = createAirbyteClient({
      apiBase: BASE,
      clientId: "id",
      clientSecret: "secret",
      fetch: (url, init) =>
        url.endsWith("/applications/token")
          ? Promise.resolve(new Response(JSON.stringify({ access_token: "t0k" })))
          : fetcher(url, init),
      retry: { attempts: 3, baseDelayMs: 1, sleep: () => Promise.resolve() },
      pollMs: 0,
      timeoutMs: 1_000,
      requestTimeoutMs: 20,
    });
    await expect(client.getJob("4")).resolves.toMatchObject({ status: "running" });
    expect(attempts).toBe(2);
  });

  it("stops on a client error", async () => {
    const { client } = fakeAirbyte(() => ({ status: 404 }));
    await expect(client.getJob("1")).rejects.toThrow("HTTP 404");
  });
});

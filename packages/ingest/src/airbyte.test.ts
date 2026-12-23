import { describe, expect, it } from "vitest";
import { createAirbyteClient, type AirbyteSettings } from "./airbyte.ts";
import { createAirbyteSyncs } from "./airbyte-sync.ts";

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
    requestTimeoutMs: 5_000,
  };
  return { calls, client: createAirbyteClient(settings) };
}

function jobCalls(calls: readonly Call[]): string[] {
  return calls.filter((call) => call.path !== "/applications/token").map((call) => `${call.method} ${call.path}`);
}

describe("Airbyte client", () => {
  it("starts a sync and reads its status on one access token", async () => {
    let polls = 0;
    const { calls, client } = fakeAirbyte((call) => {
      if (call.method === "POST") return { status: 200, body: { jobId: 41, status: "pending", jobType: "sync" } };
      polls += 1;
      return { status: 200, body: { jobId: 41, status: polls < 2 ? "running" : "succeeded" } };
    });
    const syncs = createAirbyteSyncs(client, { demo: { shopify: [CONNECTION] } });
    const started = await syncs.start({ clientId: "demo", target: "shopify" });
    expect(started).toEqual({ kind: "started", runs: [{ connectionId: CONNECTION, jobId: "41" }], notStarted: [] });
    const runs = started.kind === "started" ? started.runs : [];
    await expect(syncs.status(runs)).resolves.toMatchObject({ kind: "running" });
    await expect(syncs.status(runs)).resolves.toMatchObject({ kind: "succeeded" });
    expect(calls.find((call) => call.method === "POST" && call.path === "/jobs")?.body).toEqual({
      connectionId: CONNECTION,
      jobType: "sync",
    });
    expect(jobCalls(calls)).toEqual(["POST /jobs", "GET /jobs/41", "GET /jobs/41"]);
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

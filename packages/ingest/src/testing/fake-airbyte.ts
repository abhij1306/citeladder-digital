import { randomUUID } from "node:crypto";
import { createAirbyteClient, type AirbyteClient, type AirbyteJobStatus } from "../airbyte.ts";

export const FAKE_AIRBYTE_BASE = "http://airbyte.test/api/public/v1";

type Resource = "sources" | "destinations" | "connections";
type Stored = { readonly id: string; readonly name: string; body: Readonly<Record<string, unknown>> };
export type FakeCall = { readonly method: string; readonly path: string };

const ID_FIELD: Readonly<Record<Resource, string>> = {
  sources: "sourceId",
  destinations: "destinationId",
  connections: "connectionId",
};

function isResource(value: string): value is Resource {
  return value === "sources" || value === "destinations" || value === "connections";
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export type FakeAirbyte = {
  readonly client: AirbyteClient;
  readonly calls: FakeCall[];
  readonly stored: (resource: Resource) => readonly Stored[];
  readonly setJob: (jobId: string, status: AirbyteJobStatus) => void;
};

export function fakeAirbyte(pageLimit = 100): FakeAirbyte {
  const store: Record<Resource, Stored[]> = { sources: [], destinations: [], connections: [] };
  const jobs = new Map<string, AirbyteJobStatus>();
  const calls: FakeCall[] = [];
  let nextJob = 100;

  const list = (resource: Resource, url: URL): Response => {
    const offset = Number(url.searchParams.get("offset") ?? "0");
    const limit = Math.min(pageLimit, Number(url.searchParams.get("limit") ?? "20"));
    const data = store[resource]
      .slice(offset, offset + limit)
      .map((item) => ({ ...item.body, name: item.name, [ID_FIELD[resource]]: item.id }));
    return json({ data });
  };

  const create = (resource: Resource, body: Record<string, unknown>): Response => {
    const item = { id: randomUUID(), name: String(body["name"]), body };
    store[resource].push(item);
    return json({ ...body, [ID_FIELD[resource]]: item.id });
  };

  const update = (resource: Resource, id: string, body: Record<string, unknown>): Response => {
    const item = store[resource].find((candidate) => candidate.id === id);
    if (item === undefined) return json({ detail: "not found" }, 404);
    item.body = { ...item.body, ...body };
    return json({ ...item.body, name: item.name, [ID_FIELD[resource]]: item.id });
  };

  const jobsRoute = (method: string, path: string, body: Record<string, unknown>): Response => {
    if (method === "POST") {
      nextJob += 1;
      const jobId = String(nextJob);
      jobs.set(jobId, "pending");
      return json({ jobId: nextJob, status: "pending", jobType: "sync", connectionId: body["connectionId"] });
    }
    const jobId = path.split("/")[2] ?? "";
    const status = jobs.get(jobId);
    return status === undefined ? json({ detail: "not found" }, 404) : json({ jobId: Number(jobId), status });
  };

  const route = (input: string, init?: RequestInit): Response => {
    const url = new URL(input);
    const path = url.pathname.replace(new URL(FAKE_AIRBYTE_BASE).pathname, "");
    const method = init?.method ?? "GET";
    calls.push({ method, path: `${path}${url.search}` });
    const body: Record<string, unknown> = typeof init?.body === "string" ? JSON.parse(init.body) : {};
    if (path === "/applications/token") return json({ access_token: "t0k", expires_in: 180 });
    if (path.startsWith("/jobs")) return jobsRoute(method, path, body);
    const [resource = "", id] = path.slice(1).split("/");
    if (!isResource(resource)) return json({ detail: "not found" }, 404);
    if (id !== undefined) return method === "PATCH" ? update(resource, id, body) : json({ detail: "not found" }, 404);
    return method === "POST" ? create(resource, body) : list(resource, url);
  };

  const fetcher = (input: string, init?: RequestInit): Promise<Response> => Promise.resolve(route(input, init));

  return {
    client: createAirbyteClient({
      apiBase: FAKE_AIRBYTE_BASE,
      clientId: "id",
      clientSecret: "secret",
      fetch: fetcher,
      retry: { attempts: 2, baseDelayMs: 1, sleep: () => Promise.resolve() },
      pollMs: 0,
      timeoutMs: 1_000,
      requestTimeoutMs: 1_000,
    }),
    calls,
    stored: (resource) => store[resource],
    setJob: (jobId, status) => {
      jobs.set(jobId, status);
    },
  };
}

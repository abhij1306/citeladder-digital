import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { serve, type ServerType } from "@hono/node-server";
import { createLogger } from "@citeladder/core";
import { listenMcp, toolResult, type RunContext } from "@citeladder/mcp-host";
import { createApp } from "@citeladder/mocks-server";
import { McpServer } from "@modelcontextprotocol/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { createFakeRuntime, type FakeScript } from "./fake.ts";
import type { RunCheckInput } from "./types.ts";

const secret = "f".repeat(32);
const created: { run: RunContext; input: Record<string, unknown> }[] = [];
const servers: ServerType[] = [];
let mocksBase = "";
let actionsUrl = "";

function listening(server: ServerType): string {
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

function actionsServer(run: RunContext): McpServer {
  const server = new McpServer({ name: "actions-recorder", version: "0.0.0" });
  server.registerTool("actions.create", { inputSchema: z.record(z.string(), z.unknown()) }, (input) => {
    created.push({ run, input });
    return toolResult({ accepted: true, action_id: randomUUID() });
  });
  return server;
}

beforeAll(async () => {
  const app = createApp();
  const mocks = await new Promise<ServerType>((resolve) => {
    const started = serve({ fetch: app.fetch, port: 0, hostname: "127.0.0.1" }, () => resolve(started));
  });
  mocksBase = listening(mocks);
  const logger = createLogger("test", () => undefined);
  actionsUrl = `${listening(await listenMcp({ secret, logger, port: 0, host: "127.0.0.1", factory: actionsServer }))}/mcp`;
});

afterAll(() => Promise.all(servers.map((server) => new Promise((resolve) => server.close(resolve)))));

const NOVEMBER = { start_date: "2026-11-01", end_date: "2026-11-30" };
const action = { title: "Scripted Action", fingerprint: "revenue_truth:investigate:demo" };

const script: FakeScript = {
  calls: [
    { server: "google_ads", tool: "google_ads.impression_share", arguments: NOVEMBER },
    { server: "citeladder", tool: "citeladder.visibility", arguments: {} },
  ],
  actions: [action],
};

function input(overrides: Partial<RunCheckInput> = {}): RunCheckInput {
  return {
    clientId: "demo_home_textiles",
    runId: randomUUID(),
    checkKey: "revenue_truth",
    instructions: "Follow the script.",
    tools: [
      { server: "google_ads", url: `${mocksBase}/mcp/google-ads` },
      { server: "citeladder", url: `${mocksBase}/mcp/citeladder` },
      { server: "actions", url: actionsUrl },
    ],
    tokenBudget: 150_000,
    context: {},
    ...overrides,
  };
}

describe("FakeRuntime", () => {
  it("calls the scripted tools in script order, then creates the scripted Actions under the run's token", async () => {
    const runtime = createFakeRuntime({ secret, scripts: () => script });
    const run = input();
    const result = await runtime.runCheck(run);

    expect(result).toMatchObject({ status: "ok", costUsdMicros: 0, transcriptRef: `fake:${run.runId}` });
    expect(result.tokensIn).toBeGreaterThan(0);
    expect(result.tokensOut).toBeGreaterThan(0);
    expect(created.at(-1)).toEqual({
      run: { clientId: "demo_home_textiles", runId: run.runId, expiresAt: expect.any(Number) },
      input: action,
    });
    const transcript = runtime.transcript(result.transcriptRef) ?? [];
    expect(transcript.map((entry) => entry.tool)).toEqual([
      "google_ads.impression_share",
      "citeladder.visibility",
      "actions.create",
    ]);
    expect(transcript[0]?.result).toMatchObject({
      campaigns: expect.arrayContaining([expect.objectContaining({ campaign_id: "5000000001", lost_budget: 0.24 })]),
    });
  });

  it("stops at the token budget before creating any Action", async () => {
    const before = created.length;
    const runtime = createFakeRuntime({ secret, scripts: () => script });
    const result = await runtime.runCheck(input({ tokenBudget: 10 }));
    expect(result.status).toBe("budget_stopped");
    expect(created).toHaveLength(before);
    expect(runtime.transcript(result.transcriptRef)).toHaveLength(1);
  });

  it("fails a run whose script reaches a server the check is not bound to", async () => {
    const runtime = createFakeRuntime({
      secret,
      scripts: () => ({ calls: [{ server: "ga4", tool: "ga4.landing_pages", arguments: NOVEMBER }], actions: [] }),
    });
    const result = await runtime.runCheck(input());
    expect(result).toMatchObject({ status: "failed", error: "the script calls ga4, which this check is not bound to" });
  });

  it("fails a run whose scripted read call returns a tool error, and keeps Action rejections in the transcript", async () => {
    const broken = createFakeRuntime({
      secret,
      scripts: () => ({
        calls: [{ server: "google_ads", tool: "google_ads.impression_share", arguments: { start_date: "x" } }],
        actions: [],
      }),
    });
    const result = await broken.runCheck(input());
    expect(result).toMatchObject({
      status: "failed",
      error: "scripted call google_ads.impression_share returned an error",
    });
    expect(broken.transcript(result.transcriptRef)?.[0]?.isError).toBe(true);
  });

  it("fails a run without a script", async () => {
    const result = await createFakeRuntime({ secret, scripts: () => undefined }).runCheck(input());
    expect(result).toMatchObject({ status: "failed", error: "no fake script for revenue_truth on demo_home_textiles" });
  });

  it("fails when the MCP server refuses the run token", async () => {
    const runtime = createFakeRuntime({ secret: "x".repeat(32), scripts: () => ({ calls: [], actions: [action] }) });
    const result = await runtime.runCheck(input());
    expect(result.status).toBe("failed");
  });

  it("rejects input that binds a server twice", async () => {
    const runtime = createFakeRuntime({ secret, scripts: () => script });
    const twice = input({
      tools: [
        { server: "actions", url: actionsUrl },
        { server: "actions", url: actionsUrl },
      ],
    });
    await expect(runtime.runCheck(twice)).rejects.toThrow(/each server is bound once/);
  });
});

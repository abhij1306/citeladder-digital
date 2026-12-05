import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createLogger } from "@citeladder/core";
import { verifyRunToken } from "@citeladder/mcp-host";
import { describe, expect, it } from "vitest";
import { agentDefinition, budgetCents, createManagedAgentsRuntime } from "./managed.ts";
import type { RunCheckInput } from "./types.ts";

const secret = "m".repeat(32);

type Recorded = { readonly method: string; readonly path: string; readonly body: unknown };
type Json = Record<string, unknown>;

type FakeApiOptions = {
  readonly agents?: readonly Json[];
  readonly events?: readonly Json[];
  readonly usage?: Json;
  readonly failSessionCreate?: boolean;
  readonly failCredential?: boolean;
};

const USAGE = {
  input_tokens: 1_200,
  output_tokens: 300,
  cache_read_input_tokens: 9_000,
  cache_creation: { ephemeral_5m_input_tokens: 800 },
  list_cost: { amount: "37", currency: "USD" },
};

const END_TURN = { type: "session.status_idle", stop_reason: { type: "end_turn" }, stop_details: null };

function modelRequest(input: number, output: number): Json {
  return {
    type: "span.model_request_end",
    is_error: false,
    model_usage: {
      input_tokens: input,
      output_tokens: output,
      cache_creation_input_tokens: 0,
      cache_read_input_tokens: 0,
    },
  };
}

function fakeApi(options: FakeApiOptions = {}) {
  const requests: Recorded[] = [];
  let ids = 0;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const sse = (events: readonly Json[]) =>
    new Response(
      events
        .map(
          (event, index) =>
            `event: message\ndata: ${JSON.stringify({ id: `sevt_${index}`, processed_at: "", ...event })}\n\n`,
        )
        .join(""),
      { headers: { "content-type": "text/event-stream" } },
    );
  const page = (data: readonly Json[]) => json({ data, has_more: false, next_page: null });

  const fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(url, init);
    const path = new URL(request.url).pathname;
    const text = await request.text();
    requests.push({ method: request.method, path, body: text === "" ? undefined : JSON.parse(text) });
    ids += 1;
    const route = `${request.method} ${path.replaceAll(/\/(agent|env|vlt|sesn)_[\w-]+/g, "/:id")}`;
    switch (route) {
      case "GET /v1/environments":
        return page([]);
      case "POST /v1/environments":
        return json({ id: "env_1", name: "citeladder-checks", archived_at: null });
      case "GET /v1/agents":
        return page(options.agents ?? []);
      case "POST /v1/agents":
        return json({ id: "agent_1", version: 1 });
      case "POST /v1/agents/:id":
        return json({ id: path.split("/").at(-1), version: 8 });
      case "POST /v1/vaults":
        return json({ id: `vlt_${ids}` });
      case "POST /v1/vaults/:id/credentials":
        return options.failCredential === true
          ? json({ type: "error", error: { type: "api_error", message: "vault down" } }, 500)
          : json({ id: `cred_${ids}` });
      case "POST /v1/vaults/:id/archive":
        return json({ id: `cred_${ids}` });
      case "POST /v1/sessions":
        return options.failSessionCreate === true
          ? json({ type: "error", error: { type: "api_error", message: "boom" } }, 500)
          : json({ id: "sesn_1", status: "idle" });
      case "GET /v1/sessions/:id/events/stream":
        return sse(options.events ?? [modelRequest(100, 20), END_TURN]);
      case "POST /v1/sessions/:id/events":
        return json({ data: [] });
      case "GET /v1/sessions/:id":
        return json({ id: "sesn_1", usage: options.usage ?? USAGE });
      default:
        return json({ type: "error", error: { type: "not_found_error", message: route } }, 404);
    }
  };

  const client = new Anthropic({ apiKey: "test-key", baseURL: "http://managed.test", maxRetries: 0, fetch });
  const find = (method: string, pattern: RegExp) =>
    requests.filter((entry) => entry.method === method && pattern.test(entry.path));
  return { client, requests, find };
}

function input(overrides: Partial<RunCheckInput> = {}): RunCheckInput {
  return {
    clientId: "demo_home_textiles",
    runId: randomUUID(),
    checkKey: "revenue_truth",
    instructions: "Check revenue truth with these thresholds.",
    tools: [
      { server: "warehouse", url: "https://mcp.example.test/warehouse/mcp" },
      { server: "actions", url: "https://mcp.example.test/actions/mcp" },
    ],
    tokenBudget: 150_000,
    context: { period: "30d", timezone: "Asia/Kolkata" },
    ...overrides,
  };
}

function runtimeFor(api: ReturnType<typeof fakeApi>) {
  return createManagedAgentsRuntime({ client: api.client, secret, logger: createLogger("test", () => undefined) });
}

describe("ManagedAgentsRuntime", () => {
  it("runs a check as one session with per-run MCP credentials and reports usage and list cost", async () => {
    const api = fakeApi();
    const run = input();
    const result = await runtimeFor(api).runCheck(run);

    expect(result).toEqual({
      status: "ok",
      tokensIn: 2_000,
      tokensOut: 300,
      costUsdMicros: 370_000,
      transcriptRef: "managed:sesn_1",
    });

    const [environment] = api.find("POST", /^\/v1\/environments$/);
    expect(environment?.body).toMatchObject({
      config: {
        type: "cloud",
        networking: { type: "limited", allow_mcp_servers: true, allow_package_managers: false },
      },
    });

    const [agent] = api.find("POST", /^\/v1\/agents$/);
    expect(agent?.body).toMatchObject({
      name: expect.stringMatching(/^citeladder-revenue_truth-[0-9a-f]{8}$/),
      model: "claude-sonnet-5-5",
      mcp_servers: [
        { type: "url", name: "actions", url: "https://mcp.example.test/actions/mcp" },
        { type: "url", name: "warehouse", url: "https://mcp.example.test/warehouse/mcp" },
      ],
      tools: [
        {
          type: "mcp_toolset",
          mcp_server_name: "actions",
          default_config: { permission_policy: { type: "always_allow" } },
        },
        {
          type: "mcp_toolset",
          mcp_server_name: "warehouse",
          default_config: { permission_policy: { type: "always_allow" } },
        },
      ],
    });

    const credentials = api.find("POST", /^\/v1\/vaults\/vlt_\w+\/credentials$/).map((entry) => entry.body as Json);
    expect(credentials.map((body) => (body["auth"] as Json)["mcp_server_url"]).toSorted()).toEqual([
      "https://mcp.example.test/actions/mcp",
      "https://mcp.example.test/warehouse/mcp",
    ]);
    for (const body of credentials) {
      const auth = body["auth"] as { type: string; token: string };
      expect(auth.type).toBe("static_bearer");
      expect(verifyRunToken(auth.token, secret)).toMatchObject({ clientId: run.clientId, runId: run.runId });
    }

    const [session] = api.find("POST", /^\/v1\/sessions$/);
    expect(session?.body).toMatchObject({
      agent: { type: "agent_with_overrides", id: "agent_1", version: 1, system: run.instructions },
      environment_id: "env_1",
      budget: { type: "limit", max_list_cost: { amount: "150", currency: "USD" } },
      metadata: { client_id: run.clientId, run_id: run.runId, check_key: "revenue_truth" },
    });

    const [kickoff] = api.find("POST", /^\/v1\/sessions\/sesn_1\/events$/);
    expect(JSON.stringify(kickoff?.body)).toContain('{\\"period\\":\\"30d\\",\\"timezone\\":\\"Asia/Kolkata\\"}');
    expect(api.find("POST", /^\/v1\/vaults\/vlt_\w+\/archive$/)).toHaveLength(1);
  });

  it("runs a skill with only its listed tools enabled and returns the agent's last message as the report", async () => {
    const report = '{"answer":"done","findings":[],"caveats":[]}';
    const api = fakeApi({
      events: [
        { type: "agent.message", content: [{ type: "text", text: "Reading the data." }] },
        modelRequest(100, 20),
        { type: "agent.message", content: [{ type: "text", text: report }] },
        { type: "agent.message", content: [] },
        END_TURN,
      ],
    });
    const run = input();
    const result = await runtimeFor(api).runSkill({
      clientId: run.clientId,
      runId: run.runId,
      skillKey: "search_term_waste",
      instructions: "Find wasted search terms.",
      tools: run.tools,
      allowedTools: ["sql.query", "actions.create"],
      tokenBudget: 100_000,
      maxRunSeconds: 600,
      context: { inputs: { period_days: 30 } },
    });

    expect(result).toMatchObject({ status: "ok", finalText: report });
    const [agent] = api.find("POST", /^\/v1\/agents$/);
    expect(agent?.body).toMatchObject({
      name: expect.stringMatching(/^citeladder-skill_search_term_waste-[0-9a-f]{8}$/),
      tools: [
        {
          mcp_server_name: "actions",
          default_config: { enabled: false },
          configs: [{ name: "actions.create", enabled: true }],
        },
        {
          mcp_server_name: "warehouse",
          default_config: { enabled: false },
          configs: [{ name: "sql.query", enabled: true }],
        },
      ],
    });
    const [kickoff] = api.find("POST", /^\/v1\/sessions\/sesn_1\/events$/);
    expect(JSON.stringify(kickoff?.body)).toContain("only the report JSON object");
  });

  it("writes ad copy as a session with no tools and no vault and parses the JSON answer", async () => {
    const answer = '{"prompt":"Quilt on a bed in morning light."}';
    const api = fakeApi({
      events: [modelRequest(400, 60), { type: "agent.message", content: [{ type: "text", text: answer }] }, END_TURN],
    });
    const result = await runtimeFor(api).runWriter({
      clientId: "demo_home_textiles",
      runId: randomUUID(),
      task: "ad_prompt",
      instructions: "Write one image prompt.",
      input: { brief: "Cool quilts", product: null, direction: null },
      outputSchema: { type: "object" },
      tokenBudget: 20_000,
      maxRunSeconds: 100,
    });

    expect(result).toMatchObject({ status: "ok", output: { prompt: "Quilt on a bed in morning light." } });
    expect(api.find("POST", /^\/v1\/vaults/)).toEqual([]);
    const [agent] = api.find("POST", /^\/v1\/agents$/);
    expect(agent?.body).toMatchObject({
      name: expect.stringMatching(/^citeladder-writer_ad_prompt-[0-9a-f]{8}$/),
      mcp_servers: [],
      tools: [],
    });
    const [session] = api.find("POST", /^\/v1\/sessions$/);
    expect(session?.body).toMatchObject({ vault_ids: [], budget: { max_list_cost: { amount: "20" } } });
  });

  it("creates the environment and the check's agent once across runs", async () => {
    const api = fakeApi();
    const runtime = runtimeFor(api);
    await runtime.runCheck(input());
    await runtime.runCheck(input());
    expect(api.find("POST", /^\/v1\/environments$/)).toHaveLength(1);
    expect(api.find("POST", /^\/v1\/agents$/)).toHaveLength(1);
    expect(api.find("POST", /^\/v1\/sessions$/)).toHaveLength(2);
  });

  it("reuses the agent with the same tool configuration and keeps one agent per configuration", async () => {
    const run = input();
    const definition = agentDefinition({
      agentKey: run.checkKey,
      tools: run.tools,
      model: "claude-sonnet-5-5",
      namePrefix: "citeladder",
    });
    const other = { ...definition.metadata, config_hash: "other" };
    const api = fakeApi({
      agents: [
        { id: "agent_other", version: 2, archived_at: null, metadata: other },
        { id: "agent_match", version: 3, archived_at: null, metadata: definition.metadata },
      ],
    });
    const runtime = runtimeFor(api);
    await runtime.runCheck(run);
    expect(api.find("POST", /^\/v1\/sessions$/)[0]?.body).toMatchObject({ agent: { id: "agent_match", version: 3 } });
    await runtime.runCheck(input({ tools: [{ server: "actions", url: "https://mcp.example.test/actions/mcp" }] }));
    expect(api.find("POST", /^\/v1\/agents$/)).toHaveLength(1);
    expect(api.find("POST", /^\/v1\/agents\/agent_/)).toHaveLength(0);
  });

  it("interrupts the session once the run passes its token budget", async () => {
    const api = fakeApi({ events: [modelRequest(900, 200), modelRequest(900, 200), END_TURN] });
    const result = await runtimeFor(api).runCheck(input({ tokenBudget: 1_500 }));
    expect(result.status).toBe("budget_stopped");
    const sent = api.find("POST", /^\/v1\/sessions\/sesn_1\/events$/).map((entry) => JSON.stringify(entry.body));
    expect(sent.filter((body) => body.includes("user.interrupt"))).toHaveLength(1);
  });

  it.each([
    [{ type: "session.status_idle", stop_reason: { type: "budget_reached" }, stop_details: null }, "budget_stopped"],
    [{ type: "session.status_idle", stop_reason: { type: "retries_exhausted" }, stop_details: null }, "failed"],
    [
      {
        type: "session.status_idle",
        stop_reason: { type: "refusal" },
        stop_details: { type: "refusal", category: null, explanation: null },
      },
      "failed",
    ],
    [
      {
        type: "session.status_idle",
        stop_reason: { type: "requires_action", event_ids: ["sevt_1"] },
        stop_details: null,
      },
      "failed",
    ],
  ])("maps idle %j to %s", async (event, status) => {
    const result = await runtimeFor(fakeApi({ events: [event] })).runCheck(input());
    expect(result.status).toBe(status);
  });

  it("reports the last session error when the session terminates", async () => {
    const events = [
      { type: "session.error", error: { type: "mcp_connection_failed_error", message: "warehouse unreachable" } },
      { type: "session.status_terminated" },
    ];
    const result = await runtimeFor(fakeApi({ events })).runCheck(input());
    expect(result).toMatchObject({ status: "failed", error: "warehouse unreachable", transcriptRef: "managed:sesn_1" });
  });

  it("fails and still archives the run vault when the session cannot start", async () => {
    const api = fakeApi({ failSessionCreate: true });
    const result = await runtimeFor(api).runCheck(input());
    expect(result).toMatchObject({ status: "failed", tokensIn: 0, costUsdMicros: 0 });
    expect(result.transcriptRef).toMatch(/^managed:none:/);
    expect(api.find("POST", /^\/v1\/vaults\/vlt_\w+\/archive$/)).toHaveLength(1);
  });

  it("archives the run vault when a credential cannot be stored", async () => {
    const api = fakeApi({ failCredential: true });
    const result = await runtimeFor(api).runCheck(input());
    expect(result).toMatchObject({ status: "failed", error: expect.stringMatching(/vault down/) });
    expect(api.find("POST", /^\/v1\/vaults\/vlt_\w+\/archive$/)).toHaveLength(1);
    expect(api.find("POST", /^\/v1\/sessions$/)).toHaveLength(0);
  });

  it("interrupts a failed session so it stops spending", async () => {
    const idle = { type: "session.status_idle", stop_reason: { type: "requires_action", event_ids: ["sevt_1"] } };
    const api = fakeApi({ events: [{ ...idle, stop_details: null }] });
    await runtimeFor(api).runCheck(input());
    const sent = api.find("POST", /^\/v1\/sessions\/sesn_1\/events$/).map((entry) => JSON.stringify(entry.body));
    expect(sent.filter((body) => body.includes("user.interrupt"))).toHaveLength(1);
  });

  it("caps the session's list cost from the token budget", () => {
    expect(budgetCents(150_000, 10)).toBe(150);
    expect(budgetCents(30_000, 10)).toBe(30);
    expect(budgetCents(1, 10)).toBe(1);
  });
});

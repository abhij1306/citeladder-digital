import { createHash } from "node:crypto";
import type Anthropic from "@anthropic-ai/sdk";
import { reportJson, type Logger } from "@citeladder/core";
import {
  DEFAULT_RUN_TOKEN_TTL_SECONDS,
  errorMessage,
  mintRunToken,
  runCheckInputSchema,
  runSkillInputSchema,
  runWriterInputSchema,
  type AgentRuntime,
  type McpServerName,
  type RunCheckInput,
  type RunInput,
  type RunResult,
  type RunSkillInput,
  type RunWriterInput,
  type SkillRunResult,
  type ToolBinding,
  type WriterRunResult,
} from "./types.ts";

type AgentCreate = Anthropic.Beta.Agents.AgentCreateParams;
type SessionJob = {
  readonly input: RunInput & Pick<RunCheckInput, "instructions" | "tokenBudget">;
  readonly agentKey: string;
  readonly kickoff: string;
  readonly maxRunSeconds: number;
  readonly allowedTools: readonly string[] | undefined;
};
type StreamEvent = Anthropic.Beta.Sessions.BetaManagedAgentsStreamSessionEvents;
type SessionUsage = Anthropic.Beta.Sessions.BetaManagedAgentsSessionUsage;

export const DEFAULT_AGENT_MODEL = "claude-sonnet-5-5";
export const DEFAULT_ENVIRONMENT_NAME = "citeladder-checks";
export const DEFAULT_MAX_RUN_SECONDS = 1_200;
export const DEFAULT_USD_PER_MILLION_TOKENS_CAP = 10;

const AGENT_APP = "citeladder";
const CENTS_TO_MICROS = 10_000;

export type ManagedAgentsRuntimeOptions = {
  readonly client: Anthropic;
  readonly secret: string;
  readonly logger: Logger;
  readonly model?: string;
  readonly agentNamePrefix?: string;
  readonly environmentId?: string;
  readonly environmentName?: string;
  readonly maxRunSeconds?: number;
  readonly usdPerMillionTokensCap?: number;
  readonly now?: () => number;
};

type Outcome =
  { readonly kind: "ok" } | { readonly kind: "budget_stopped" } | { readonly kind: "failed"; readonly error: string };

type LiveSession = { readonly id: string; readonly signal: AbortSignal };
type Tally = { tokensIn: number; tokensOut: number; lastError: string | undefined; finalText: string | null };

function newTally(): Tally {
  return { tokensIn: 0, tokensOut: 0, lastError: undefined, finalText: null };
}

const ALLOW = { type: "always_allow" as const };

const TOOL_PREFIX_SERVER: Readonly<Record<string, McpServerName>> = { sql: "warehouse" };

function serverOfTool(tool: string): string {
  const prefix = tool.split(".")[0] ?? tool;
  return TOOL_PREFIX_SERVER[prefix] ?? prefix;
}

function toolset(server: string, allowedTools: readonly string[] | undefined) {
  if (allowedTools === undefined) {
    return {
      type: "mcp_toolset" as const,
      mcp_server_name: server,
      default_config: { enabled: true, permission_policy: ALLOW },
    };
  }
  return {
    type: "mcp_toolset" as const,
    mcp_server_name: server,
    default_config: { enabled: false, permission_policy: ALLOW },
    configs: allowedTools
      .filter((name) => serverOfTool(name) === server)
      .toSorted((a, b) => a.localeCompare(b))
      .map((name) => ({ name, enabled: true })),
  };
}

export function agentDefinition(options: {
  readonly agentKey: string;
  readonly tools: readonly ToolBinding[];
  readonly model: string;
  readonly namePrefix: string;
  readonly allowedTools?: readonly string[];
}): AgentCreate {
  const servers = options.tools.toSorted((a, b) => a.server.localeCompare(b.server));
  const config = {
    model: options.model,
    mcp_servers: servers.map((tool) => ({ type: "url" as const, name: tool.server, url: tool.url })),
    tools: servers.map((tool) => toolset(tool.server, options.allowedTools)),
  };
  const configHash = createHash("sha256").update(JSON.stringify(config)).digest("hex").slice(0, 32);
  return {
    ...config,
    name: `${options.namePrefix}-${options.agentKey}-${configHash.slice(0, 8)}`,
    description: `CiteLadder ${options.agentKey}. Read-only tools plus actions.create; instructions arrive per session.`,
    system: `You run the CiteLadder ${options.agentKey} analysis. The session's instructions replace this text.`,
    metadata: { app: AGENT_APP, prefix: options.namePrefix, check_key: options.agentKey, config_hash: configHash },
  };
}

export function budgetCents(tokenBudget: number, usdPerMillionTokens: number): number {
  return Math.max(1, Math.ceil((tokenBudget * usdPerMillionTokens * 100) / 1_000_000));
}

export function kickoffMessage(input: RunCheckInput): string {
  return [
    `Run the ${input.checkKey} check for client ${input.clientId} (run ${input.runId}).`,
    "Run context (JSON):",
    JSON.stringify(input.context),
    "Your only output is actions.create calls. If nothing meets the thresholds, create no Action and end your turn.",
  ].join("\n");
}

export function skillKickoffMessage(input: RunSkillInput): string {
  return [
    `Run the ${input.skillKey} skill for client ${input.clientId} (run ${input.runId}).`,
    "Run context (JSON):",
    JSON.stringify(input.context),
    "Raise Actions only through actions.create. End with one message that is only the report JSON object described in your instructions, with no other text.",
  ].join("\n");
}

export function writerKickoffMessage(input: RunWriterInput): string {
  return [
    `Write the ${input.task} for client ${input.clientId} (run ${input.runId}).`,
    "Input (JSON):",
    JSON.stringify(input.input),
    "Answer with one message that is only a JSON object matching this JSON Schema, with no other text:",
    JSON.stringify(input.outputSchema),
  ].join("\n");
}

function messageText(content: readonly { readonly type: string; readonly text?: string }[]): string {
  return content.flatMap((block) => (block.type === "text" && block.text !== undefined ? [block.text] : [])).join("");
}

function costMicros(usage: SessionUsage | undefined): number {
  const amount = usage?.list_cost?.amount;
  return amount === undefined ? 0 : Number(amount) * CENTS_TO_MICROS;
}

function settledTokens(usage: SessionUsage | undefined, tally: Tally) {
  if (usage?.input_tokens === undefined || usage.output_tokens === undefined) {
    return { tokensIn: tally.tokensIn, tokensOut: tally.tokensOut };
  }
  const creation = usage.cache_creation;
  const created = (creation?.ephemeral_5m_input_tokens ?? 0) + (creation?.ephemeral_1h_input_tokens ?? 0);
  return { tokensIn: usage.input_tokens + created, tokensOut: usage.output_tokens };
}

function idleOutcome(event: Extract<StreamEvent, { type: "session.status_idle" }>, overBudget: boolean): Outcome {
  const reason = event.stop_reason;
  switch (reason.type) {
    case "end_turn":
      return overBudget ? { kind: "budget_stopped" } : { kind: "ok" };
    case "budget_reached":
      return { kind: "budget_stopped" };
    case "retries_exhausted":
      return { kind: "failed", error: "the session exhausted its retries" };
    case "refusal":
      return { kind: "failed", error: `the model refused (${event.stop_details?.category ?? "uncategorised"})` };
    case "requires_action":
      return { kind: "failed", error: "a tool call waited for approval; check tools must be always_allow" };
    default: {
      const unexpected: never = reason;
      return { kind: "failed", error: `unexpected stop reason ${JSON.stringify(unexpected)}` };
    }
  }
}

export function createManagedAgentsRuntime(options: ManagedAgentsRuntimeOptions): AgentRuntime {
  const { client, logger } = options;
  const now = options.now ?? Date.now;
  const model = options.model ?? DEFAULT_AGENT_MODEL;
  const namePrefix = options.agentNamePrefix ?? AGENT_APP;
  const maxRunSeconds = options.maxRunSeconds ?? DEFAULT_MAX_RUN_SECONDS;
  const usdCap = options.usdPerMillionTokensCap ?? DEFAULT_USD_PER_MILLION_TOKENS_CAP;
  const agents = new Map<string, Promise<{ readonly id: string; readonly version: number }>>();
  let environment: Promise<string> | undefined;

  const findOrCreateEnvironment = async (): Promise<string> => {
    if (options.environmentId !== undefined) return options.environmentId;
    const name = options.environmentName ?? DEFAULT_ENVIRONMENT_NAME;
    for await (const existing of client.beta.environments.list()) {
      if (existing.name === name && existing.archived_at === null) return existing.id;
    }
    const created = await client.beta.environments.create({
      name,
      description: "CiteLadder checks: MCP tools only, no package managers.",
      config: {
        type: "cloud",
        networking: { type: "limited", allow_mcp_servers: true, allow_package_managers: false },
      },
    });
    return created.id;
  };

  const findOrCreateAgent = async (definition: AgentCreate) => {
    const wanted = definition.metadata ?? {};
    const matches = (metadata: Readonly<Record<string, string>>) =>
      ["app", "prefix", "check_key", "config_hash"].every((key) => metadata[key] === wanted[key]);
    for await (const existing of client.beta.agents.list()) {
      if (existing.archived_at === null && matches(existing.metadata))
        return { id: existing.id, version: existing.version };
    }
    const created = await client.beta.agents.create(definition);
    return { id: created.id, version: created.version };
  };

  const agentFor = (job: SessionJob) => {
    const definition = agentDefinition({
      agentKey: job.agentKey,
      tools: job.input.tools,
      model,
      namePrefix,
      ...(job.allowedTools === undefined ? {} : { allowedTools: job.allowedTools }),
    });
    const key = `${job.agentKey}:${definition.metadata?.["config_hash"] ?? ""}`;
    const cached = agents.get(key) ?? findOrCreateAgent(definition);
    agents.set(key, cached);
    cached.catch(() => agents.delete(key));
    return cached;
  };

  const environmentId = () => {
    environment ??= findOrCreateEnvironment();
    environment.catch(() => {
      environment = undefined;
    });
    return environment;
  };

  const createVault = async (input: RunInput) => {
    const vault = await client.beta.vaults.create({
      display_name: `citeladder run ${input.runId}`,
      metadata: { app: AGENT_APP, client_id: input.clientId, run_id: input.runId },
    });
    return vault.id;
  };

  const addRunCredentials = async (vaultId: string, job: SessionJob) => {
    const token = mintRunToken(job.input, {
      secret: options.secret,
      ttlSeconds: Math.max(DEFAULT_RUN_TOKEN_TTL_SECONDS, job.maxRunSeconds * 2),
      nowMs: now(),
    });
    await Promise.all(
      job.input.tools.map((tool) =>
        client.beta.vaults.credentials.create(vaultId, {
          display_name: `${tool.server} run token`,
          auth: { type: "static_bearer", mcp_server_url: tool.url, token },
        }),
      ),
    );
  };

  const interrupt = (sessionId: string) =>
    client.beta.sessions.events.send(sessionId, { events: [{ type: "user.interrupt" }] }).then(
      () => undefined,
      (error: unknown) => {
        logger.warn("session not interrupted", { session_id: sessionId, error: errorMessage(error) });
      },
    );

  const drive = async (session: LiveSession, job: SessionJob, tally: Tally): Promise<Outcome> => {
    const { id: sessionId, signal } = session;
    const stream = await client.beta.sessions.events.stream(sessionId, {}, { signal });
    await client.beta.sessions.events.send(sessionId, {
      events: [{ type: "user.message", content: [{ type: "text", text: job.kickoff }] }],
    });
    let overBudget = false;
    for await (const event of stream) {
      switch (event.type) {
        case "span.model_request_end":
          tally.tokensIn += event.model_usage.input_tokens + event.model_usage.cache_creation_input_tokens;
          tally.tokensOut += event.model_usage.output_tokens;
          if (!overBudget && tally.tokensIn + tally.tokensOut > job.input.tokenBudget) {
            overBudget = true;
            await client.beta.sessions.events.send(sessionId, { events: [{ type: "user.interrupt" }] });
          }
          break;
        case "agent.message": {
          const text = messageText(event.content);
          if (text.trim() !== "") tally.finalText = text;
          break;
        }
        case "session.error":
          tally.lastError = event.error.message;
          break;
        case "session.status_idle":
          return idleOutcome(event, overBudget);
        case "session.status_terminated":
          return { kind: "failed", error: tally.lastError ?? "the session terminated" };
        default:
          break;
      }
    }
    return {
      kind: "failed",
      error: signal.aborted ? `the run passed ${job.maxRunSeconds} s` : "the event stream ended early",
    };
  };

  const runSession = async (job: SessionJob, tally: Tally): Promise<RunResult> => {
    const { input } = job;
    let sessionId: string | undefined;
    let vaultId: string | undefined;
    let outcome: Outcome;
    const signal = AbortSignal.timeout(job.maxRunSeconds * 1000);
    try {
      const [agent, environmentIdValue] = await Promise.all([agentFor(job), environmentId()]);
      if (input.tools.length > 0) {
        vaultId = await createVault(input);
        await addRunCredentials(vaultId, job);
      }
      const session = await client.beta.sessions.create({
        agent: { type: "agent_with_overrides", id: agent.id, version: agent.version, system: input.instructions },
        environment_id: environmentIdValue,
        vault_ids: vaultId === undefined ? [] : [vaultId],
        title: `${job.agentKey} ${input.clientId} ${input.runId}`,
        budget: {
          type: "limit",
          max_list_cost: { amount: String(budgetCents(input.tokenBudget, usdCap)), currency: "USD" },
        },
        metadata: { client_id: input.clientId, run_id: input.runId, check_key: job.agentKey },
      });
      sessionId = session.id;
      outcome = await drive({ id: session.id, signal }, job, tally);
    } catch (error) {
      outcome = { kind: "failed", error: errorMessage(error) };
    }
    if (sessionId !== undefined && outcome.kind === "failed") await interrupt(sessionId);

    const finalUsage =
      sessionId === undefined
        ? undefined
        : await client.beta.sessions.retrieve(sessionId).then(
            (session) => session.usage,
            (error: unknown) => {
              logger.warn("session usage unavailable", { session_id: sessionId ?? null, error: errorMessage(error) });
              return undefined;
            },
          );
    if (vaultId !== undefined) {
      const archived = vaultId;
      await client.beta.vaults.archive(archived).catch((error: unknown) => {
        logger.warn("run vault not archived", { vault_id: archived, error: errorMessage(error) });
      });
    }

    const usage = {
      ...settledTokens(finalUsage, tally),
      costUsdMicros: costMicros(finalUsage),
      transcriptRef: sessionId === undefined ? `managed:none:${input.runId}` : `managed:${sessionId}`,
    };
    logger.info("agent run finished", {
      client_id: input.clientId,
      run_id: input.runId,
      agent: job.agentKey,
      status: outcome.kind,
      session_id: sessionId ?? null,
    });
    switch (outcome.kind) {
      case "ok":
        return { status: "ok", ...usage };
      case "budget_stopped":
        return { status: "budget_stopped", ...usage };
      case "failed":
        return { status: "failed", error: outcome.error, ...usage };
      default: {
        const unexpected: never = outcome;
        throw new Error(`unexpected outcome ${JSON.stringify(unexpected)}`);
      }
    }
  };

  const runCheck = (raw: RunCheckInput): Promise<RunResult> => {
    const input = runCheckInputSchema.parse(raw);
    return runSession(
      {
        input,
        agentKey: input.checkKey,
        kickoff: kickoffMessage(input),
        maxRunSeconds,
        allowedTools: undefined,
      },
      newTally(),
    );
  };

  const runSkill = async (raw: RunSkillInput): Promise<SkillRunResult> => {
    const input = runSkillInputSchema.parse(raw);
    const tally = newTally();
    const result = await runSession(
      {
        input,
        agentKey: `skill_${input.skillKey}`,
        kickoff: skillKickoffMessage(input),
        maxRunSeconds: Math.min(maxRunSeconds, input.maxRunSeconds),
        allowedTools: input.allowedTools,
      },
      tally,
    );
    return { ...result, finalText: tally.finalText };
  };

  const runWriter = async (raw: RunWriterInput): Promise<WriterRunResult> => {
    const input = runWriterInputSchema.parse(raw);
    const tally = newTally();
    const result = await runSession(
      {
        input: { ...input, tools: [] },
        agentKey: `writer_${input.task}`,
        kickoff: writerKickoffMessage(input),
        maxRunSeconds: Math.min(maxRunSeconds, input.maxRunSeconds),
        allowedTools: undefined,
      },
      tally,
    );
    return { ...result, output: tally.finalText === null ? null : (reportJson(tally.finalText) ?? null) };
  };

  return { kind: "managed", runCheck, runSkill, runWriter };
}

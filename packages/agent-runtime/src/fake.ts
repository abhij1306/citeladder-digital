import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import {
  bindingFor,
  DEFAULT_RUN_TOKEN_TTL_SECONDS,
  errorMessage,
  MCP_SERVER_NAMES,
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
  type WriterRunResult,
} from "./types.ts";

export const fakeScriptSchema = z.object({
  calls: z.array(
    z.object({
      server: z.enum(MCP_SERVER_NAMES),
      tool: z.string().min(1),
      arguments: z.record(z.string(), z.unknown()).default({}),
    }),
  ),
  actions: z.array(z.record(z.string(), z.unknown())),
  report: z.unknown().optional(),
});
export type FakeScript = z.infer<typeof fakeScriptSchema>;

export type FakeScriptSource = (input: RunCheckInput) => FakeScript | undefined;
export type FakeSkillScriptSource = (input: RunSkillInput) => FakeScript | undefined;
export type FakeWriterScriptSource = (input: RunWriterInput) => unknown;

export type TranscriptEntry = {
  readonly server: McpServerName;
  readonly tool: string;
  readonly arguments: Record<string, unknown>;
  readonly isError: boolean;
  readonly result: unknown;
};

export type FakeRuntime = AgentRuntime & {
  readonly transcript: (ref: string) => readonly TranscriptEntry[] | undefined;
};

export type FakeRuntimeOptions = {
  readonly secret: string;
  readonly scripts: FakeScriptSource;
  readonly skillScripts?: FakeSkillScriptSource;
  readonly writerScripts?: FakeWriterScriptSource;
  readonly tokenTtlSeconds?: number;
  readonly now?: () => number;
};

export const FAKE_TRANSCRIPTS_KEPT = 200;
const CHARS_PER_TOKEN = 4;

function estimateTokens(value: unknown): number {
  return Math.ceil(JSON.stringify(value ?? null).length / CHARS_PER_TOKEN);
}

type FakeRun = {
  readonly entries: TranscriptEntry[];
  tokensIn: number;
  tokensOut: number;
};

function noScript(runId: string, what: string): RunResult {
  return {
    status: "failed",
    error: `no fake script for ${what}`,
    tokensIn: 0,
    tokensOut: 0,
    costUsdMicros: 0,
    transcriptRef: `fake:${runId}`,
  };
}

function connector(input: RunInput, token: string) {
  const clients = new Map<McpServerName, Client>();
  const get = async (server: McpServerName): Promise<Client> => {
    const existing = clients.get(server);
    if (existing !== undefined) return existing;
    const binding = bindingFor(input, server);
    if (binding === undefined) throw new Error(`the script calls ${server}, which this check is not bound to`);
    const client = new Client({ name: "citeladder-fake-runtime", version: "1.0.0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(binding.url), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
      }),
    );
    clients.set(server, client);
    return client;
  };
  const close = () => Promise.allSettled([...clients.values()].map((client) => client.close()));
  return { get, close };
}

export function createFakeRuntime(options: FakeRuntimeOptions): FakeRuntime {
  const now = options.now ?? Date.now;
  const transcripts = new Map<string, readonly TranscriptEntry[]>();

  const keep = (ref: string, entries: readonly TranscriptEntry[]) => {
    transcripts.set(ref, entries);
    const oldest = transcripts.keys().next();
    if (transcripts.size > FAKE_TRANSCRIPTS_KEPT && oldest.done !== true) transcripts.delete(oldest.value);
  };

  const replay = async (
    input: RunInput & { readonly tokenBudget: number; readonly allowed: (tool: string) => boolean },
    script: FakeScript,
  ): Promise<RunResult> => {
    const transcriptRef = `fake:${input.runId}`;
    const run: FakeRun = { entries: [], tokensIn: 0, tokensOut: 0 };
    const usage = () => ({ tokensIn: run.tokensIn, tokensOut: run.tokensOut, costUsdMicros: 0, transcriptRef });
    const token = mintRunToken(input, {
      secret: options.secret,
      ttlSeconds: options.tokenTtlSeconds ?? DEFAULT_RUN_TOKEN_TTL_SECONDS,
      nowMs: now(),
    });
    const mcp = connector(input, token);

    const call = async (server: McpServerName, tool: string, args: Record<string, unknown>) => {
      if (!input.allowed(tool)) {
        run.entries.push({ server, tool, arguments: args, isError: true, result: { error: `${tool} is not enabled` } });
        return true;
      }
      const client = await mcp.get(server);
      const result = await client.callTool({ name: tool, arguments: args });
      run.tokensOut += estimateTokens({ tool, args });
      run.tokensIn += estimateTokens(result.content);
      run.entries.push({
        server,
        tool,
        arguments: args,
        isError: result.isError === true,
        result: result.structuredContent ?? result.content,
      });
      return result.isError === true;
    };

    const steps = [
      ...script.calls.map((step) => ({ ...step, read: true })),
      ...script.actions.map((action) => ({
        server: "actions" as const,
        tool: "actions.create",
        arguments: action,
        read: false,
      })),
    ];
    const runStepsInScriptOrder = async (index: number): Promise<RunResult> => {
      const step = steps[index];
      if (step === undefined) return { status: "ok", ...usage() };
      const failedCall = await call(step.server, step.tool, step.arguments);
      if (failedCall && step.read) {
        return { status: "failed", error: `scripted call ${step.tool} returned an error`, ...usage() };
      }
      if (run.tokensIn + run.tokensOut > input.tokenBudget) return { status: "budget_stopped", ...usage() };
      return runStepsInScriptOrder(index + 1);
    };

    try {
      return await runStepsInScriptOrder(0);
    } catch (error) {
      return { status: "failed", error: errorMessage(error), ...usage() };
    } finally {
      keep(transcriptRef, run.entries);
      await mcp.close();
    }
  };

  const runCheck = async (raw: RunCheckInput): Promise<RunResult> => {
    const input = runCheckInputSchema.parse(raw);
    const script = options.scripts(input);
    if (script === undefined) return noScript(input.runId, `${input.checkKey} on ${input.clientId}`);
    return replay({ ...input, allowed: () => true }, script);
  };

  const runSkill = async (raw: RunSkillInput): Promise<SkillRunResult> => {
    const input = runSkillInputSchema.parse(raw);
    const script = options.skillScripts?.(input);
    if (script === undefined)
      return { ...noScript(input.runId, `${input.skillKey} on ${input.clientId}`), finalText: null };
    const allowed = new Set(input.allowedTools);
    const result = await replay({ ...input, allowed: (tool) => allowed.has(tool) }, script);
    return { ...result, finalText: script.report === undefined ? null : JSON.stringify(script.report) };
  };

  const writeFromScript = (raw: RunWriterInput): WriterRunResult => {
    const input = runWriterInputSchema.parse(raw);
    const output = options.writerScripts?.(input);
    if (output === undefined) return { ...noScript(input.runId, `${input.task} on ${input.clientId}`), output: null };
    const usage = {
      tokensIn: estimateTokens({ instructions: input.instructions, input: input.input }),
      tokensOut: estimateTokens(output),
      costUsdMicros: 0,
      transcriptRef: `fake:${input.runId}`,
    };
    return usage.tokensIn + usage.tokensOut > input.tokenBudget
      ? { status: "budget_stopped", ...usage, output: null }
      : { status: "ok", ...usage, output };
  };

  const runWriter = (raw: RunWriterInput): Promise<WriterRunResult> => Promise.resolve(raw).then(writeFromScript);

  return { kind: "fake", runCheck, runSkill, runWriter, transcript: (ref) => transcripts.get(ref) };
}

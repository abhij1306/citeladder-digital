import { CHECK_KEYS, clientSlugSchema, LIMITS, skillKeySchema } from "@citeladder/core";
import { signRunToken } from "@citeladder/mcp-host";
import { z } from "zod";

export const MCP_SERVER_NAMES = ["warehouse", "actions", "google_ads", "meta_ads", "ga4", "citeladder"] as const;
export type McpServerName = (typeof MCP_SERVER_NAMES)[number];

export function serverOfTool(tool: string): string {
  const prefix = tool.split(".")[0] ?? tool;
  return prefix === "sql" ? "warehouse" : prefix;
}

export const toolBindingSchema = z.object({
  server: z.enum(MCP_SERVER_NAMES),
  url: z.url({ protocol: /^https?$/ }),
});
export type ToolBinding = z.infer<typeof toolBindingSchema>;

const runInputShape = {
  clientId: clientSlugSchema,
  runId: z.uuid(),
  instructions: z.string().trim().min(1),
  tools: z
    .array(toolBindingSchema)
    .min(1)
    .refine((tools) => new Set(tools.map((tool) => tool.server)).size === tools.length, "each server is bound once"),
  tokenBudget: z.number().int().positive(),
  context: z.record(z.string(), z.unknown()),
};

export const runCheckInputSchema = z.object({ ...runInputShape, checkKey: z.enum(CHECK_KEYS) });
export type RunCheckInput = z.infer<typeof runCheckInputSchema>;

export const runSkillInputSchema = z.object({
  ...runInputShape,
  skillKey: skillKeySchema,
  allowedTools: z.array(z.string().min(1)).min(1),
  maxRunSeconds: z.number().int().positive().max(LIMITS.skillRunSeconds),
});
export type RunSkillInput = z.infer<typeof runSkillInputSchema>;
export type RunInput = Pick<RunCheckInput, "clientId" | "runId" | "tools">;

export const WRITER_TASKS = ["ad_copy", "ad_prompt", "creator_script"] as const;
export type WriterTask = (typeof WRITER_TASKS)[number];

export const runWriterInputSchema = z.object({
  clientId: clientSlugSchema,
  runId: z.uuid(),
  task: z.enum(WRITER_TASKS),
  instructions: z.string().trim().min(1),
  input: z.record(z.string(), z.unknown()),
  outputSchema: z.record(z.string(), z.unknown()),
  tokenBudget: z.number().int().positive(),
  maxRunSeconds: z.number().int().positive().max(LIMITS.adWriterRunSeconds),
});
export type RunWriterInput = z.infer<typeof runWriterInputSchema>;

export type RunUsage = {
  readonly tokensIn: number;
  readonly tokensOut: number;
  readonly costUsdMicros: number;
  readonly transcriptRef: string;
};

export type RunResult =
  | (RunUsage & { readonly status: "ok" })
  | (RunUsage & { readonly status: "budget_stopped" })
  | (RunUsage & { readonly status: "failed"; readonly error: string });

export type SkillRunResult = RunResult & { readonly finalText: string | null };
export type WriterRunResult = RunResult & { readonly output: unknown };

export type AgentRuntime = {
  readonly kind: "fake" | "managed";
  readonly runCheck: (input: RunCheckInput) => Promise<RunResult>;
  readonly runSkill: (input: RunSkillInput) => Promise<SkillRunResult>;
  readonly runWriter: (input: RunWriterInput) => Promise<WriterRunResult>;
};

export const DEFAULT_RUN_TOKEN_TTL_SECONDS = 3_600;

export type RunTokenOptions = {
  readonly secret: string;
  readonly ttlSeconds: number;
  readonly nowMs: number;
};

export function mintRunToken(input: Pick<RunInput, "clientId" | "runId">, options: RunTokenOptions): string {
  const expiresAt = Math.floor(options.nowMs / 1000) + options.ttlSeconds;
  return signRunToken({ clientId: input.clientId, runId: input.runId, expiresAt }, options.secret);
}

export function bindingFor(input: RunInput, server: McpServerName): ToolBinding | undefined {
  return input.tools.find((tool) => tool.server === server);
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

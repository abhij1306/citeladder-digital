import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MCP_SERVER_NAMES } from "@citeladder/agent-runtime";
import {
  AGENT_REQUESTS,
  CHECK_KEYS,
  clientSlugSchema,
  SCHEDULE_TIMEZONE,
  type CheckKey,
  type Thresholds,
} from "@citeladder/core";
import { z } from "zod";

export const AGENTS_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const MEASUREMENT_QUERIES_DIR = join(AGENTS_ROOT, "measurement-queries");
export const DECLINE_REASONS_SHOWN = 10;

const toolName = z.string().regex(/^[a-z0-9_]+\.[a-z0-9_]+$/);

export const boundToolsSchema = z
  .object({
    servers: z.array(z.enum(MCP_SERVER_NAMES)).min(1),
    tools: z.array(toolName).min(1),
  })
  .refine((value) => value.tools.every((tool) => new Set<string>(value.servers).has(serverOfTool(tool))), {
    message: "every tool belongs to a bound server",
  });

export const checkToolsSchema = boundToolsSchema.refine(
  (value) => value.servers.includes("actions") && value.tools.includes("actions.create"),
  { message: "every check binds actions and may call actions.create" },
);
export type CheckTools = z.infer<typeof checkToolsSchema>;

export const checkDefaultsSchema = z.object({
  schedule_cron: z.string().min(1),
  token_budget: z.number().int().positive(),
  thresholds: z.record(z.string(), z.number()),
});
export type CheckDefaultsFile = z.infer<typeof checkDefaultsSchema>;

export const checkContextSchema = z.object({
  client_id: clientSlugSchema,
  as_of: z.iso.date(),
  timezone: z.string().min(1).default(SCHEDULE_TIMEZONE),
  decline_reasons: z.array(z.string().min(1)).max(DECLINE_REASONS_SHOWN).default([]),
  request: z.enum(AGENT_REQUESTS).optional(),
});
export type CheckContext = z.infer<typeof checkContextSchema>;

const scriptedCallSchema = z.object({
  server: z.enum(MCP_SERVER_NAMES),
  tool: toolName,
  arguments: z.record(z.string(), z.unknown()).default({}),
  expect: z.unknown().optional(),
});
export type ScriptedCall = z.infer<typeof scriptedCallSchema>;

export const scenarioBase = {
  description: z.string().min(1),
  mocks: z.string().min(1).default("demo"),
  as_of: z.iso.date(),
  decline_reasons: z.array(z.string().min(1)).max(DECLINE_REASONS_SHOWN).default([]),
  fixture: z.array(z.string().min(1)),
  calls: z.array(scriptedCallSchema).min(1),
};

export const scenarioSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("positive"),
    ...scenarioBase,
    actions: z.array(z.record(z.string(), z.unknown())).min(1),
    expected_fingerprints: z.array(z.string().min(1)).min(1),
  }),
  z.object({
    kind: z.literal("negative"),
    ...scenarioBase,
    actions: z.array(z.record(z.string(), z.unknown())).max(0),
    expected_fingerprints: z.array(z.string()).max(0),
  }),
]);
export type Scenario = z.infer<typeof scenarioSchema> & { readonly name: string };

export type CheckDefinition = {
  readonly key: CheckKey;
  readonly instructions: string;
  readonly tools: CheckTools;
  readonly defaults: CheckDefaultsFile;
  readonly scenarios: readonly Scenario[];
};

export function serverOfTool(tool: string): string {
  const prefix = tool.slice(0, tool.indexOf("."));
  if (prefix === "sql") return "warehouse";
  return prefix;
}

export async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(JSON.parse(await readFile(path, "utf8")));
  if (!parsed.success) throw new Error(`${path}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}

async function loadScenarios(folder: string): Promise<readonly Scenario[]> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".json")).toSorted();
  return Promise.all(
    files.map(async (file) => ({
      ...(await readJson(join(folder, file), scenarioSchema)),
      name: file.replace(/\.json$/, ""),
    })),
  );
}

export async function loadCheck(key: CheckKey, root: string = AGENTS_ROOT): Promise<CheckDefinition> {
  const folder = join(root, key);
  const [instructions, tools, defaults, scenarios] = await Promise.all([
    readFile(join(folder, "instructions.md"), "utf8"),
    readJson(join(folder, "tools.json"), checkToolsSchema),
    readJson(join(folder, "defaults.json"), checkDefaultsSchema),
    loadScenarios(join(folder, "scenarios")),
  ]);
  return { key, instructions, tools, defaults, scenarios };
}

export async function installedChecks(root: string = AGENTS_ROOT): Promise<readonly CheckKey[]> {
  const entries = new Set(await readdir(root));
  return CHECK_KEYS.filter((key) => entries.has(key));
}

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;
const DECLINE_REASONS = "decline_reasons";

export class UnknownPlaceholderError extends Error {
  constructor(name: string) {
    super(`instructions use {{${name}}}, which is neither a threshold nor ${DECLINE_REASONS}`);
    this.name = "UnknownPlaceholderError";
  }
}

function declineList(reasons: readonly string[]): string {
  if (reasons.length === 0) return "- (none recorded)";
  return reasons
    .slice(0, DECLINE_REASONS_SHOWN)
    .map((reason) => `- ${reason.replaceAll(/\s+/g, " ")}`)
    .join("\n");
}

export function renderInstructions(
  template: string,
  input: { readonly thresholds: Thresholds; readonly declineReasons: readonly string[] },
): string {
  return template.replaceAll(PLACEHOLDER, (_, name: string) => {
    if (name === DECLINE_REASONS) return declineList(input.declineReasons);
    const value = input.thresholds[name];
    if (value === undefined) throw new UnknownPlaceholderError(name);
    return String(value);
  });
}

export function placeholdersIn(template: string): ReadonlySet<string> {
  return new Set([...template.matchAll(PLACEHOLDER)].flatMap((match) => match[1] ?? []));
}

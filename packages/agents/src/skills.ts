import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { evidenceNumbers, unsourcedMentions } from "@citeladder/core/numbers";
import type { FakeScript, FakeSkillScriptSource } from "@citeladder/agent-runtime";
import {
  CHECK_KEYS,
  clientSlugSchema,
  LIMITS,
  SCHEDULE_TIMEZONE,
  SKILL_KEY_PATTERN,
  skillInputsSchema,
  skillReportDraftSchema,
  type SkillInputs,
  type SkillReportDraft,
} from "@citeladder/core";
import { z } from "zod";
import { AGENTS_ROOT, boundToolsSchema, readJson, scenarioBase, type CheckTools } from "./catalog.ts";

export const SKILLS_ROOT = join(AGENTS_ROOT, "skills");

export const skillMetaSchema = z.object({
  title: z.string().trim().min(1).max(LIMITS.skillTitleChars),
  description: z.string().trim().min(1).max(LIMITS.skillDescriptionChars),
  check_key: z.enum(CHECK_KEYS),
  version: z.number().int().positive(),
  raises_actions: z.boolean().default(true),
});

export const skillBudgetSchema = z.object({
  token_budget: z.number().int().positive(),
  max_run_seconds: z.number().int().positive().max(LIMITS.skillRunSeconds),
});

export const SKILL_READ_TOOLS: ReadonlySet<string> = new Set([
  "sql.schema",
  "sql.query",
  "actions.list_open",
  "google_ads.campaign_performance",
  "google_ads.impression_share",
  "google_ads.search_terms",
  "meta_ads.campaign_insights",
  "meta_ads.creative_insights",
  "ga4.landing_pages",
  "ga4.sessions_by_source",
  "citeladder.visibility",
  "citeladder.sources",
  "citeladder.objections",
]);

export const skillToolsSchema = boundToolsSchema.refine(
  (value) => value.tools.every((tool) => tool === "actions.create" || SKILL_READ_TOOLS.has(tool)),
  { message: "skills use the listed read tools plus actions.create only" },
);

const skillScenarioExtras = {
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).default({}),
  report: skillReportDraftSchema,
};

export const skillScenarioSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("positive"),
    ...scenarioBase,
    ...skillScenarioExtras,
    actions: z.array(z.record(z.string(), z.unknown())),
    expected_fingerprints: z.array(z.string().min(1)),
  }),
  z.object({
    kind: z.literal("negative"),
    ...scenarioBase,
    ...skillScenarioExtras,
    actions: z.array(z.record(z.string(), z.unknown())).max(0),
    expected_fingerprints: z.array(z.string()).max(0),
  }),
]);
export type SkillScenario = z.infer<typeof skillScenarioSchema> & { readonly name: string };

export const skillContextSchema = z.object({
  client_id: clientSlugSchema,
  as_of: z.iso.date(),
  timezone: z.string().min(1).default(SCHEDULE_TIMEZONE),
  inputs: z.record(z.string(), z.union([z.string(), z.number(), z.null()])),
});

export type SkillDefinition = {
  readonly key: string;
  readonly meta: z.infer<typeof skillMetaSchema>;
  readonly instructions: string;
  readonly inputs: SkillInputs;
  readonly tools: CheckTools;
  readonly budget: z.infer<typeof skillBudgetSchema>;
  readonly scenarios: readonly SkillScenario[];
};

export type SkillCatalog = ReadonlyMap<string, SkillDefinition>;

async function loadSkillScenarios(folder: string): Promise<readonly SkillScenario[]> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".json")).toSorted();
  return Promise.all(
    files.map(async (file) => ({
      ...(await readJson(join(folder, file), skillScenarioSchema)),
      name: file.replace(/\.json$/, ""),
    })),
  );
}

export async function loadSkill(key: string, root: string = SKILLS_ROOT): Promise<SkillDefinition> {
  const folder = join(root, key);
  const [meta, instructions, inputs, tools, budget, scenarios] = await Promise.all([
    readJson(join(folder, "skill.json"), skillMetaSchema),
    readFile(join(folder, "instructions.md"), "utf8"),
    readJson(join(folder, "inputs.json"), skillInputsSchema),
    readJson(join(folder, "tools.json"), skillToolsSchema),
    readJson(join(folder, "budget.json"), skillBudgetSchema),
    loadSkillScenarios(join(folder, "scenarios")),
  ]);
  const problems = [
    ...(tools.tools.includes("actions.create") === meta.raises_actions
      ? []
      : ["tools.json must list actions.create exactly when the skill raises Actions"]),
    ...scenarioProblems(meta.raises_actions, scenarios),
  ];
  if (problems.length > 0) throw new Error(`${folder}: ${problems.join("; ")}`);
  return { key, meta, instructions, inputs, tools, budget, scenarios };
}

export function scenarioProblems(raisesActions: boolean, scenarios: readonly SkillScenario[]): readonly string[] {
  const kinds = new Set(scenarios.map((scenario) => scenario.kind));
  const missing = (["positive", "negative"] as const).filter((kind) => !kinds.has(kind));
  return [
    ...missing.map((kind) => `needs a ${kind} scenario`),
    ...scenarios.flatMap((scenario) => {
      const raisesAny = scenario.actions.length > 0 || scenario.expected_fingerprints.length > 0;
      const raisesChecked = scenario.actions.length > 0 && scenario.expected_fingerprints.length > 0;
      if (!raisesActions && raisesAny) return [`${scenario.name} raises Actions, but the skill raises none`];
      if (raisesActions && scenario.kind === "positive" && !raisesChecked) {
        return [`${scenario.name} must raise an Action and name its fingerprint`];
      }
      return [];
    }),
  ];
}

export async function installedSkills(root: string = SKILLS_ROOT): Promise<readonly string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isDirectory() && SKILL_KEY_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .toSorted();
}

export async function loadSkillCatalog(root: string = SKILLS_ROOT): Promise<SkillCatalog> {
  const keys = await installedSkills(root);
  const loaded = await Promise.all(keys.map((key) => loadSkill(key, root)));
  return new Map(loaded.map((skill) => [skill.key, skill]));
}

export function skillRows(catalog: SkillCatalog) {
  return [...catalog.values()].map((skill) => ({
    skillKey: skill.key,
    title: skill.meta.title,
    description: skill.meta.description,
    checkKey: skill.meta.check_key,
    inputsSchema: skill.inputs,
    tokenBudget: skill.budget.token_budget,
    version: skill.meta.version,
  }));
}

export function skillScript(skill: SkillDefinition, scenario: SkillScenario, clientId: string): FakeScript {
  return {
    calls: scenario.calls.map((call) => ({ server: call.server, tool: call.tool, arguments: call.arguments })),
    actions: scenario.actions.map((action) => ({ ...action, client_id: clientId, check: skill.meta.check_key })),
    report: scenario.report,
  };
}

export function catalogSkillScripts(
  catalog: SkillCatalog,
  isDemoClient: (clientId: string) => boolean,
): FakeSkillScriptSource {
  return (input) => {
    const skill = catalog.get(input.skillKey);
    if (skill === undefined) return undefined;
    const kind = isDemoClient(input.clientId) ? "positive" : "negative";
    const scenario = skill.scenarios.find((candidate) => candidate.kind === kind);
    return scenario === undefined ? undefined : skillScript(skill, scenario, input.clientId);
  };
}

export function reportFigureProblems(report: SkillReportDraft): readonly string[] {
  const all = report.findings.flatMap((finding) => evidenceNumbers(finding.evidence));
  return [
    ...unsourcedMentions(report.answer, all).map((mention) => `answer says "${mention}", which no evidence holds`),
    ...report.findings.flatMap((finding, index) =>
      unsourcedMentions(`${finding.title}. ${finding.detail}`, evidenceNumbers(finding.evidence)).map(
        (mention) => `finding ${index} says "${mention}", which its evidence does not hold`,
      ),
    ),
  ];
}

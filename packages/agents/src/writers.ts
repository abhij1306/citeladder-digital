import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  createAdWriter,
  createFakeRuntime,
  errorMessage,
  fakeAdWriterScript,
  WRITER_TASKS,
  type AdWriter,
  type AgentRuntime,
  type WriterRunRecord,
  type WriterTask,
} from "@citeladder/agent-runtime";
import { COPY_FIELDS, LIMITS, namesCompetitor, scriptFactsSchema, scriptLines } from "@citeladder/core";
import { z } from "zod";
import { AGENTS_ROOT, readJson } from "./catalog.ts";
import type { ScenarioOutcome } from "./harness.ts";

export const WRITERS_ROOT = join(AGENTS_ROOT, "writers");

const writerScenarioSchema = z.object({
  kind: z.literal("positive"),
  facts: z.object({
    brief: z.string().trim().min(1),
    product: z.object({ title: z.string().min(1), price: z.string().nullable() }).nullable(),
    kind: scriptFactsSchema.shape.kind.default("ugc"),
    ads: scriptFactsSchema.shape.ads.default([]),
  }),
  competitors: z.array(z.string().min(1)),
  note: z.string().nullable(),
});

export type WriterScenario = z.infer<typeof writerScenarioSchema> & {
  readonly task: WriterTask;
  readonly name: string;
};

export async function loadWriterScenarios(root: string = WRITERS_ROOT): Promise<readonly WriterScenario[]> {
  const perTask = await Promise.all(
    WRITER_TASKS.map(async (task) => {
      const folder = join(root, task);
      const files = (await readdir(folder)).filter((file) => file.endsWith(".json")).toSorted();
      return Promise.all(
        files.map(async (file) => ({
          ...(await readJson(join(folder, file), writerScenarioSchema)),
          task,
          name: file.replace(/\.json$/, ""),
        })),
      );
    }),
  );
  return perTask.flat();
}

export function fakeWriterRuntime(secret: string): () => AgentRuntime {
  return () => createFakeRuntime({ secret, scripts: () => undefined, writerScripts: fakeAdWriterScript });
}

async function textsOf(
  writer: AdWriter,
  scenario: WriterScenario,
  input: WriterScenario["facts"] & { readonly clientId: string; readonly competitors: readonly string[] },
): Promise<readonly string[]> {
  switch (scenario.task) {
    case "ad_copy": {
      const copy = await writer.writeCopy(input);
      return COPY_FIELDS.flatMap((field) => copy[field].map((item) => item.text));
    }
    case "ad_prompt":
      return [await writer.writePrompt({ ...input, note: scenario.note, medium: "image" })];
    case "creator_script":
      return scriptLines(await writer.writeScript(input));
    default: {
      const unreachable: never = scenario.task;
      return unreachable;
    }
  }
}

async function written(runtime: AgentRuntime, scenario: WriterScenario, clientId: string) {
  const records: WriterRunRecord[] = [];
  const writer = createAdWriter(runtime, {
    onRun: (record) => {
      records.push(record);
      return Promise.resolve();
    },
  });
  const input = { ...scenario.facts, clientId, competitors: scenario.competitors };
  try {
    return { texts: await textsOf(writer, scenario, input), error: null, record: records[0] };
  } catch (error) {
    return { texts: [], error: errorMessage(error), record: records[0] };
  }
}

export async function runWriterScenario(
  runtime: AgentRuntime,
  input: { readonly scenario: WriterScenario; readonly clientId: string },
): Promise<ScenarioOutcome> {
  const { scenario } = input;
  const { texts, error, record } = await written(runtime, scenario, input.clientId);
  const named = texts.filter((text) => namesCompetitor(text, scenario.competitors));
  const problems = [...(error === null ? [] : [error]), ...named.map((text) => `names a competitor: ${text}`)];
  const status = record?.status ?? "failed";
  return {
    check: `writer:${scenario.task}`,
    scenario: scenario.name,
    kind: scenario.kind,
    status,
    expected: [],
    found: [],
    missing: [],
    unexpected: [],
    rejections: 0,
    problems,
    tokens: (record?.tokensIn ?? 0) + (record?.tokensOut ?? 0),
    tokenBudget: LIMITS.adWriterTokenBudget,
    costUsdMicros: record?.costUsdMicros ?? 0,
    passed: status === "ok" && problems.length === 0,
  };
}

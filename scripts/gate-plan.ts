import { z } from "zod";

export type Gate =
  | { readonly kind: "command"; readonly taskId: string; readonly command: string }
  | { readonly kind: "descriptive"; readonly taskId: string; readonly text: string }
  | { readonly kind: "unknown"; readonly taskId: string };

const TASK_ID = /^T\d{3}$/;
const SINGLE_COMMAND = /^`([^`]+)`$/;
const overridesSchema = z.record(z.string().regex(TASK_ID), z.string().min(1));

function splitRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll(String.raw`\|`, "|"));
}

export function parsePlanGates(markdown: string): ReadonlyMap<string, string> {
  const gates = new Map<string, string>();
  for (const line of markdown.split("\n")) {
    if (!line.startsWith("|")) continue;
    const cells = splitRow(line);
    const id = cells[0] ?? "";
    const gate = cells.at(-1) ?? "";
    if (TASK_ID.test(id) && cells.length > 2 && gate !== "") gates.set(id, gate);
  }
  return gates;
}

export function parseOverrides(json: string): ReadonlyMap<string, string> {
  return new Map(Object.entries(overridesSchema.parse(JSON.parse(json))));
}

export function resolveGate(
  taskId: string,
  sources: { readonly plan: ReadonlyMap<string, string>; readonly overrides: ReadonlyMap<string, string> },
): Gate {
  const text = sources.plan.get(taskId);
  if (text === undefined) return { kind: "unknown", taskId };
  const override = sources.overrides.get(taskId);
  if (override !== undefined) return { kind: "command", taskId, command: override };
  const single = SINGLE_COMMAND.exec(text);
  if (single?.[1] !== undefined) return { kind: "command", taskId, command: single[1] };
  return { kind: "descriptive", taskId, text };
}

import { evidenceSchema, type Evidence } from "@citeladder/core";
import { z } from "zod";

export type ObservedCall = {
  readonly server: string;
  readonly tool: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly result: unknown;
};

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    return Array.isArray(actual) && expected.every((item) => actual.some((candidate) => contains(candidate, item)));
  }
  if (isRecord(expected)) {
    return isRecord(actual) && Object.entries(expected).every(([key, value]) => contains(actual[key], value));
  }
  return Object.is(actual, expected);
}

const sqlResultSchema = z.object({ rows: z.array(z.record(z.string(), z.unknown())), row_count: z.number() });

function supportedBy(evidence: Evidence, calls: readonly ObservedCall[]): boolean {
  switch (evidence.source) {
    case "sql":
      return calls.some((call) => {
        if (call.tool !== "sql.query" || call.arguments["sql"] !== evidence.query) return false;
        const result = sqlResultSchema.safeParse(call.result);
        return (
          result.success &&
          result.data.row_count === evidence.rows &&
          (evidence.snapshot.length > 0 || evidence.rows === 0) &&
          evidence.snapshot.every((row) => result.data.rows.some((candidate) => contains(candidate, row)))
        );
      });
    case "google_ads":
    case "meta_ads":
    case "ga4":
    case "citeladder":
      return calls.some(
        (call) =>
          call.server === evidence.source && call.tool === evidence.call && contains(call.result, evidence.result),
      );
    default: {
      const unreachable: never = evidence;
      return unreachable;
    }
  }
}

const actionEvidenceSchema = z.object({ evidence: z.array(evidenceSchema) });

export function unsupportedEvidence(action: unknown, calls: readonly ObservedCall[]): readonly string[] {
  const parsed = actionEvidenceSchema.safeParse(action);
  if (!parsed.success) return ["evidence does not parse"];
  return parsed.data.evidence.flatMap((item, index) =>
    supportedBy(item, calls) ? [] : [`evidence[${index}] (${item.source}) does not match any tool result in the run`],
  );
}

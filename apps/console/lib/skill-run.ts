import { z } from "zod";
import { failureText, PROBLEM_CODES } from "./send-json";

export function reportPath(clientId: string, runId: string): string {
  return `/c/${clientId}/skills/runs/${runId}`;
}

export const runOutcomeSchema = z.union([
  z.object({ run_id: z.uuid(), status: z.string() }),
  z.object({
    error: z.object({ code: z.literal("conflict") }),
    refused: z.object({ reason: z.string(), message: z.string() }),
  }),
  z.object({ error: z.object({ code: z.enum(PROBLEM_CODES), fields: z.array(z.string()).default([]) }) }),
]);

export type RunOutcome = z.infer<typeof runOutcomeSchema>;

export const NOT_SENT = "The run was not started. Check your connection and try again.";

export async function startRun(url: string, inputs: unknown): Promise<RunOutcome | undefined> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs }),
    });
    const parsed = runOutcomeSchema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

export function refusalText(outcome: Exclude<RunOutcome, { run_id: string }> | undefined): string {
  if (outcome === undefined) return NOT_SENT;
  if ("refused" in outcome) return outcome.refused.message;
  return failureText({ kind: "rejected", code: outcome.error.code, fields: outcome.error.fields });
}

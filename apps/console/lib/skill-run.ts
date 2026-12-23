import { z } from "zod";
import { failureText, postJson, type Answer, type SendFailure } from "./send-json";

export function reportPath(clientId: string, runId: string): string {
  return `/c/${clientId}/skills/runs/${runId}`;
}

const startedSchema = z.object({ run_id: z.uuid(), status: z.string() });

export const NOT_SENT = "The run was not started. Check your connection and try again.";

export function startRun(url: string, inputs: unknown): Promise<Answer<z.output<typeof startedSchema>>> {
  return postJson(url, { inputs }, startedSchema);
}

export function refusalText(failure: SendFailure): string {
  return failureText(failure, NOT_SENT);
}

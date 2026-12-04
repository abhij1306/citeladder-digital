import { z } from "zod";

export function reportPath(clientId: string, runId: string): string {
  return `/c/${clientId}/skills/runs/${runId}`;
}

export const runOutcomeSchema = z.union([
  z.object({ run_id: z.uuid(), status: z.string() }),
  z.object({
    error: z.object({ code: z.literal("conflict") }),
    refused: z.object({ reason: z.string(), message: z.string() }),
  }),
  z.object({ error: z.object({ code: z.string(), fields: z.array(z.string()).default([]) }) }),
]);

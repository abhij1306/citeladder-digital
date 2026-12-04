import { z } from "zod";

export const briefOutcomeSchema = z.object({
  outcome: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("open"), actionId: z.string() }),
    z.object({ kind: z.literal("requested") }),
    z.object({ kind: z.literal("disabled") }),
    z.object({ kind: z.literal("running") }),
    z.object({ kind: z.literal("unconfirmed") }),
    z.object({ kind: z.literal("unavailable") }),
  ]),
});
export type BriefOutcome = z.infer<typeof briefOutcomeSchema>["outcome"];

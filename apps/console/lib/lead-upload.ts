import { LEAD_STAGES } from "@citeladder/core";
import { z } from "zod";

const count = z.number().int().nonnegative();

export const leadResultSchema = z.object({
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("imported"), rowsRead: count, added: count, changed: count }),
    z.object({ kind: z.literal("unknown_stages"), rowsRead: count, words: z.array(z.string()).min(1) }),
    z.object({
      kind: z.literal("rejected"),
      rowsRead: count,
      rowsRejected: count,
      rejections: z.array(z.object({ row: count, reason: z.string() })),
    }),
  ]),
});
export type LeadResult = z.infer<typeof leadResultSchema>["result"];

const stageSchema = z.enum(LEAD_STAGES);

export type StageAnswers =
  | { readonly kind: "complete"; readonly stages: Readonly<Record<string, z.infer<typeof stageSchema>>> }
  | { readonly kind: "missing"; readonly words: readonly string[] };

export function stageAnswers(words: readonly string[], chosen: ReadonlyMap<string, string>): StageAnswers {
  const parsed = words.map((word) => ({ word, stage: stageSchema.safeParse(chosen.get(word)) }));
  const missing = parsed.filter(({ stage }) => !stage.success).map(({ word }) => word);
  if (missing.length > 0) return { kind: "missing", words: missing };
  return {
    kind: "complete",
    stages: Object.fromEntries(parsed.flatMap(({ word, stage }) => (stage.success ? [[word, stage.data]] : []))),
  };
}

import { z } from "zod";

const count = z.number().int().nonnegative();

export const reportResultSchema = z.object({
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("imported"), rowsRead: count, replaced: z.boolean() }),
    z.object({
      kind: z.literal("rejected"),
      rowsRead: count,
      rowsRejected: count,
      rejections: z.array(z.object({ row: count, reason: z.string() })),
    }),
  ]),
});
export type ReportResult = z.infer<typeof reportResultSchema>["result"];

export type ReportOption = {
  readonly value: string;
  readonly label: string;
  readonly columns: string;
};

export function rejectionText(rejection: { readonly row: number; readonly reason: string }): string {
  return rejection.row === 0 ? rejection.reason : `Row ${rejection.row}: ${rejection.reason}`;
}

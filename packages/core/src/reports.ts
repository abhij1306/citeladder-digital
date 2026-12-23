import { z } from "zod";
import { CHANNELS } from "./domain.ts";
import { GOAL_SOURCES, goalMetricSchema } from "./goals.ts";
import { LIMITS } from "./limits.ts";
import { localDateSchema, monthSchema } from "./time.ts";

const count = z.number().int().nonnegative();
const value = z.number().int().nullable();

const coverageSchema = z.object({
  elapsedDays: count,
  totalDays: count,
  startsLate: z.boolean(),
  from: localDateSchema.nullable(),
  through: localDateSchema.nullable(),
});

const resultSchema = z.object({
  metric: goalMetricSchema,
  actual: value,
  previous: value,
  target: value,
  coverage: coverageSchema,
});

const channelSchema = z.object({
  channel: z.enum(CHANNELS),
  spendPaise: value,
  results: count,
  revenuePaise: value,
});

const gapSchema = z.object({ source: z.enum(GOAL_SOURCES), newest: localDateSchema.nullable() });
const workSchema = z.object({ id: z.uuid(), title: z.string(), on: localDateSchema, result: z.string().nullable() });

export const reportSnapshotSchema = z.object({
  version: z.literal(1),
  takenOn: localDateSchema,
  through: localDateSchema.nullable(),
  wholeMonth: z.boolean(),
  counted: z.enum(["orders", "leads"]),
  results: z.array(resultSchema),
  channels: z.array(channelSchema),
  uncredited: z.object({ results: count.nullable(), revenuePaise: value }),
  gaps: z.array(gapSchema),
  done: z.array(workSchema),
  next: z.array(workSchema),
});
export type ReportSnapshot = z.output<typeof reportSnapshotSchema>;
export type ReportWork = ReportSnapshot["done"][number];

const PRINTABLE = /^[\p{Script=Latin}\p{Script=Devanagari}\p{M}\p{N}\p{P}\p{Z}\n₹$€£+<=>|~^`×÷°©®™]*$/u;
const LINE_ENDS = /\r\n?/g;

export function printable(text: string): boolean {
  return PRINTABLE.test(text);
}

const printedText = (max: number) =>
  z
    .string()
    .transform((text) => text.replaceAll(LINE_ENDS, "\n").trim())
    .pipe(z.string().max(max).refine(printable, "unsupported characters"));

export const newReportSchema = z.object({ month: monthSchema });

export const reportChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("save"),
    summary: printedText(LIMITS.reportSummaryChars),
    hidden: z.array(z.uuid()).max(LIMITS.reportItems * 2),
  }),
  z.object({ kind: z.literal("refresh") }),
  z.object({ kind: z.literal("remove") }),
]);
export type ReportChange = z.output<typeof reportChangeSchema>;

export const LOGO_TYPES = ["image/png", "image/jpeg"] as const;
export type LogoType = (typeof LOGO_TYPES)[number];

const BASE64_CHARS_PER_BYTE = 4 / 3;

export const agencyChangeSchema = z.object({
  name: printedText(LIMITS.clientNameChars).pipe(z.string().min(1)),
  contact: printedText(LIMITS.agencyContactChars),
  logo: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("keep") }),
    z.object({ kind: z.literal("remove") }),
    z.object({
      kind: z.literal("set"),
      base64: z.base64().max(Math.ceil(LIMITS.agencyLogoBytes * BASE64_CHARS_PER_BYTE) + 4),
    }),
  ]),
});
export type AgencyChange = z.output<typeof agencyChangeSchema>;

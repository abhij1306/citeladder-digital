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
  channelsThrough: localDateSchema.nullable(),
  results: z.array(resultSchema),
  channels: z.array(channelSchema),
  uncredited: z.object({ results: count.nullable(), revenuePaise: value }),
  gaps: z.array(gapSchema),
  done: z.array(workSchema),
  next: z.array(workSchema),
});
export type ReportSnapshot = z.output<typeof reportSnapshotSchema>;
export type ReportWork = ReportSnapshot["done"][number];

const PDF_LATIN = String.raw`\n\u0020-\u007e\u00a0-\u00ac\u00ae-\u0113\u0116-\u012b\u012e-\u0137\u0139-\u013e\u0141-\u0148\u014a-\u014d\u0150-\u017e\u1ea0-\u1ef9`;
const PDF_HINDI = String.raw`\p{Script=Devanagari}\u0964\u0965`;
const PDF_MARKS = String.raw`\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2032\u2033\u2039\u203a₹€™−`;
const PRINTABLE = new RegExp(`^(?:[${PDF_LATIN}${PDF_HINDI}${PDF_MARKS}]|\\u200c|\\u200d)*$`, "u");
const LINE_ENDS = /\r\n?/g;

export function printable(text: string): boolean {
  return PRINTABLE.test(text);
}

const printedText = (max: number) =>
  z
    .string()
    .transform((text) => text.replaceAll(LINE_ENDS, "\n").normalize("NFC").trim())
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

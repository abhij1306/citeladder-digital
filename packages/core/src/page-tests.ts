import { z } from "zod";
import { compareRates, SIGNIFICANCE, sessionsNeededPerSide } from "./conversion-stats.ts";
import type { RateComparison, RateSample } from "./conversion-stats.ts";
import { addDays, daysInSpan, localDateSchema, type DateSpan } from "./time.ts";
import { CONVERSION_EVENTS, landingPath, OTHER_PAGES, PAGE_NOT_SET } from "./landing-events.ts";
import { LIMITS } from "./limits.ts";

export const PAGE_TEST_DESIGNS = ["before_after", "two_pages", "entered"] as const;
export type PageTestDesign = (typeof PAGE_TEST_DESIGNS)[number];

export const PAGE_TEST_DECISIONS = ["keep", "revert", "retest"] as const;
export type PageTestDecision = (typeof PAGE_TEST_DECISIONS)[number];

function pathOf(value: string): string {
  return landingPath(/^https?:\/\//i.test(value) && URL.canParse(value) ? new URL(value).pathname : value);
}

export const pagePathSchema = z
  .string()
  .trim()
  .min(1)
  .max(LIMITS.pageUrlChars)
  .transform(pathOf)
  .refine((path) => path.startsWith("/") && path !== OTHER_PAGES && path !== PAGE_NOT_SET && !/\s/.test(path));

const text = z.string().trim().min(1).max(LIMITS.pageTestTextChars);

const base = {
  hypothesis: text,
  change: text,
  page: pagePathSchema,
  goal: z.enum(CONVERSION_EVENTS),
  startsOn: localDateSchema,
  endsOn: localDateSchema,
  liftPercent: z.coerce.number().int().min(1).max(LIMITS.pageTestLiftPercent),
};

export const newPageTestSchema = z
  .discriminatedUnion("design", [
    z.strictObject({ ...base, design: z.literal("before_after") }),
    z.strictObject({ ...base, design: z.literal("two_pages"), variantPage: pagePathSchema }),
    z.strictObject({
      ...base,
      design: z.literal("entered"),
      resultSource: z.string().trim().min(1).max(LIMITS.pageTestToolChars),
    }),
  ])
  .superRefine((test, context) => {
    const last = addDays(test.startsOn, LIMITS.pageTestDays - 1);
    if (test.endsOn < addDays(test.startsOn, LIMITS.pageTestMinDays - 1) || test.endsOn > last) {
      context.addIssue({ code: "custom", path: ["endsOn"], message: "test length" });
    }
    if (test.design === "two_pages" && test.variantPage === test.page) {
      context.addIssue({ code: "custom", path: ["variantPage"], message: "same page" });
    }
  });
export type NewPageTest = z.infer<typeof newPageTestSchema>;

const typedCount = z
  .string()
  .trim()
  .regex(/^\d[\d,]*$/)
  .transform((typed) => Number(typed.replaceAll(",", "")));
const countFrom = (least: number) =>
  z.union([z.number(), typedCount]).pipe(z.number().int().min(least).max(LIMITS.pageTestVisits));
const sample = z
  .strictObject({ sessions: countFrom(1), conversions: countFrom(0) })
  .refine((side) => side.conversions <= side.sessions, { path: ["conversions"] });

export const pageTestUpdateSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("results"), control: sample, variant: sample }),
  z.strictObject({
    kind: z.literal("decision"),
    decision: z.enum(PAGE_TEST_DECISIONS),
    note: z.string().trim().max(LIMITS.pageTestTextChars),
  }),
  z.strictObject({ kind: z.literal("cancel") }),
]);
export type PageTestUpdate = z.infer<typeof pageTestUpdateSchema>;

export type PageTestPlan = {
  readonly design: PageTestDesign;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly liftPercent: number;
  readonly cancelled: boolean;
};

export type TestSide = { readonly sample: RateSample; readonly days: number };

export type PageTestEvidence = {
  readonly today: string;
  readonly dataThrough: string | null;
  readonly goalSeen: boolean;
  readonly control: TestSide | null;
  readonly variant: TestSide | null;
};

export type PageTestState =
  "planned" | "running" | "waiting" | "cancelled" | "not_measured" | "too_small" | "no_difference" | "better" | "worse";

export type PageTestReading = {
  readonly state: PageTestState;
  readonly comparison: RateComparison | null;
  readonly neededPerSide: number | null;
  readonly cautions: readonly PageTestCaution[];
};

export const PAGE_TEST_CAUTIONS = [
  "other_changes",
  "not_random",
  "uneven_split",
  "partial_weeks",
  "missing_days",
  "under_planned",
] as const;
export type PageTestCaution = (typeof PAGE_TEST_CAUTIONS)[number];

export function controlSpan(test: Pick<PageTestPlan, "design" | "startsOn" | "endsOn">): DateSpan {
  if (test.design !== "before_after") return { from: test.startsOn, to: test.endsOn };
  const days = daysInSpan({ from: test.startsOn, to: test.endsOn });
  return { from: addDays(test.startsOn, -days), to: addDays(test.startsOn, -1) };
}

const UNEVEN_Z = 3.29;

function uneven(control: RateSample, variant: RateSample): boolean {
  const total = control.sessions + variant.sessions;
  return Math.abs(control.sessions - variant.sessions) / Math.sqrt(total) > UNEVEN_Z;
}

function cautionsFor(plan: PageTestPlan, sides: Sides, neededPerSide: number | null): readonly PageTestCaution[] {
  const days = daysInSpan({ from: plan.startsOn, to: plan.endsOn });
  const { control, variant } = sides;
  const measured = plan.design !== "entered";
  const present: Readonly<Record<PageTestCaution, boolean>> = {
    other_changes: plan.design === "before_after",
    not_random: plan.design === "two_pages",
    uneven_split: plan.design === "entered" && uneven(control.sample, variant.sample),
    partial_weeks: days % 7 !== 0,
    missing_days: measured && (control.days < days || variant.days < days),
    under_planned: neededPerSide !== null && Math.min(control.sample.sessions, variant.sample.sessions) < neededPerSide,
  };
  return PAGE_TEST_CAUTIONS.filter((caution) => present[caution]);
}

type Sides = { readonly control: TestSide; readonly variant: TestSide };

function timing(plan: PageTestPlan, evidence: PageTestEvidence): PageTestState | null {
  if (plan.cancelled) return "cancelled";
  if (evidence.today < plan.startsOn) return "planned";
  if (evidence.today <= plan.endsOn) return "running";
  if (plan.design === "entered") return evidence.variant === null ? "waiting" : null;
  return evidence.dataThrough === null || evidence.dataThrough < plan.endsOn ? "waiting" : null;
}

function outcome(comparison: RateComparison | null): PageTestState {
  if (comparison === null) return "too_small";
  if (comparison.pValue >= SIGNIFICANCE) return "no_difference";
  return comparison.difference > 0 ? "better" : "worse";
}

export function readPageTest(plan: PageTestPlan, evidence: PageTestEvidence): PageTestReading {
  const { control, variant } = evidence;
  const base = control === null || control.sample.sessions === 0 ? null : control.sample;
  const neededPerSide =
    base === null || !evidence.goalSeen
      ? null
      : sessionsNeededPerSide({
          baseRate: base.conversions / base.sessions,
          relativeLift: plan.liftPercent / 100,
        });
  const early = timing(plan, evidence);
  if (early !== null) return { state: early, comparison: null, neededPerSide, cautions: [] };
  const unread = plan.design !== "entered" && (control?.days === 0 || variant?.days === 0);
  if (!evidence.goalSeen || control === null || variant === null || unread) {
    return { state: "not_measured", comparison: null, neededPerSide: null, cautions: [] };
  }
  const comparison = compareRates(control.sample, variant.sample);
  return {
    state: outcome(comparison),
    comparison,
    neededPerSide,
    cautions: cautionsFor(plan, { control, variant }, neededPerSide),
  };
}

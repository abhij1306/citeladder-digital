import { z } from "zod";
import { COMPETITOR_AD_ANGLES } from "./competitors.ts";
import { LIMITS } from "./limits.ts";

export const SCORED_FORMATS = ["image", "video", "carousel"] as const;
export const AD_ANGLES = COMPETITOR_AD_ANGLES;
export const AD_OFFERS = ["percent_off", "amount_off", "bundle", "free_delivery", "none"] as const;
export const TRAIT_KINDS = ["format", "angle", "offer"] as const;
export const RESULT_KINDS = ["orders", "leads"] as const;

export type ScoredFormat = (typeof SCORED_FORMATS)[number];
export type AdAngle = (typeof AD_ANGLES)[number];
export type AdOffer = (typeof AD_OFFERS)[number];
export type TraitKind = (typeof TRAIT_KINDS)[number];
export type ResultKind = (typeof RESULT_KINDS)[number];

const traitSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("format"), value: z.enum(SCORED_FORMATS) }),
  z.object({ kind: z.literal("angle"), value: z.enum(AD_ANGLES) }),
  z.object({ kind: z.literal("offer"), value: z.enum(AD_OFFERS) }),
]);
export type Trait = z.infer<typeof traitSchema>;

export type AdTraits = {
  readonly format: ScoredFormat | null;
  readonly angles: readonly AdAngle[] | null;
  readonly offer: AdOffer | null;
};

export type PastAd = {
  readonly campaign: string;
  readonly spendPaise: number;
  readonly results: number;
  readonly traits: AdTraits;
};

const ANGLE_WORDS: Readonly<Record<AdAngle, readonly RegExp[]>> = {
  price: [
    /\b(?:affordable|budget|value for money|pocket[- ]friendly)\b/iu,
    /\b(?:best|low|lowest) prices?\b/iu,
    /\b(?:only|just|under|below|from|at)\s+(?:₹|rs\.?|inr)\s?\d/iu,
    /\bstarting\s+(?:₹|rs\.?|inr)\s?\d/iu,
  ],
  quality: [
    /\b(?:premium|quality|handmade|handloom|certified|durable|luxury|luxurious)\b/iu,
    /\bhand[- ]?(?:crafted|woven)\b|\blong[- ]lasting\b|\b\d+\s?gsm\b/iu,
    /\b(?:pure|100\s?%)\s+(?:cotton|linen|wool|silk)\b/iu,
  ],
  gifting: [/\b(?:gifts?|gifting|gifted|hampers?)\b/iu],
  festival: [
    /\b(?:diwali|deepavali|holi|rakhi|raksha bandhan|eid|navratri|durga puja)\b/iu,
    /\b(?:dussehra|pongal|onam|christmas|new year|karwa chauth|ganesh chaturthi)\b/iu,
    /\b(?:festive|festivals?)\b/iu,
  ],
  social_proof: [
    /\b(?:loved by|trusted by|top[- ]rated|rated \d)/iu,
    /\bbest[- ]?sell(?:er|ers|ing)\b/iu,
    /\d\s?(?:stars?\b|★)/iu,
    /\d\+?\s(?:[a-z]+ )?(?:customers|reviews|families|homes)\b/iu,
  ],
  problem_solution: [
    /\b(?:tired of|fed up|struggling|no more|say goodbye|goodbye to|never again)\b/iu,
    /\bstop (?:worrying|waking|losing)\b/iu,
    /\b(?:problems?|solutions?|solved)\b/iu,
  ],
};

const OFFER_WORDS: Readonly<Record<Exclude<AdOffer, "none">, readonly RegExp[]>> = {
  percent_off: [/\b\d{1,2}\s?%\s?(?:off|discount)/iu, /\b(?:flat|save|extra|up ?to)\s+\d{1,2}\s?%/iu],
  amount_off: [/(?:₹|\brs\.?|\binr)\s?\d[\d,]*\s?(?:\/-\s?)?off\b/iu, /\b(?:save|flat)\s+(?:₹|rs\.?|inr)\s?\d/iu],
  bundle: [/\bbuy\s+\w+,?\s+get\b|\bb\dg\d\b|\bbogo\b/iu, /\bfree gift\b|\bcombos?\b|\bbundles?\b/iu],
  free_delivery: [/\bfree (?:home |express )?(?:shipping|delivery)\b|\bdelivered free\b/iu],
};
const OFFERS_BY_STRENGTH = ["percent_off", "amount_off", "bundle", "free_delivery"] as const;

const says = (text: string, words: readonly RegExp[]) => words.some((word) => word.test(text));

export function textTraits(text: string): Pick<AdTraits, "angles" | "offer"> {
  if (text.trim() === "") return { angles: null, offer: null };
  return {
    angles: AD_ANGLES.filter((angle) => says(text, ANGLE_WORDS[angle])),
    offer: OFFERS_BY_STRENGTH.find((offer) => says(text, OFFER_WORDS[offer])) ?? "none",
  };
}

export function adTraits(input: {
  readonly format: string;
  readonly title: string | null;
  readonly body: string | null;
}): AdTraits {
  const format = input.format.toLowerCase();
  return {
    format: SCORED_FORMATS.find((known) => known === format) ?? null,
    ...textTraits(input.body === null ? "" : [input.title ?? "", input.body].join("\n")),
  };
}

export function traitList(traits: AdTraits): readonly Trait[] {
  return [
    ...(traits.format === null ? [] : [{ kind: "format" as const, value: traits.format }]),
    ...(traits.angles ?? []).map((value) => ({ kind: "angle" as const, value })),
    ...(traits.offer === null ? [] : [{ kind: "offer" as const, value: traits.offer }]),
  ];
}

function holds(traits: AdTraits, trait: Trait): boolean | null {
  switch (trait.kind) {
    case "format":
      return traits.format === null ? null : traits.format === trait.value;
    case "angle":
      return traits.angles === null ? null : traits.angles.includes(trait.value);
    case "offer":
      return traits.offer === null ? null : traits.offer === trait.value;
    default: {
      const unreachable: never = trait;
      return unreachable;
    }
  }
}

type Side = { readonly ads: number; readonly spendPaise: number; readonly results: number; readonly expected: number };

export type TraitScore = {
  readonly score: number;
  readonly low: number;
  readonly high: number;
  readonly strength: "early" | "solid";
};

export type TraitEvidence = {
  readonly trait: Trait;
  readonly ads: number;
  readonly otherAds: number;
  readonly campaigns: number;
  readonly results: number;
  readonly costPaise: number | null;
  readonly otherCostPaise: number | null;
  readonly score: TraitScore | null;
};

const NO_SIDE: Side = { ads: 0, spendPaise: 0, results: 0, expected: 0 };
const AD_TO_AD_SPREAD = 0.5;
const USUAL_DIFFERENCE = 0.35;
const RANGE_WIDTH = 1.28;
const HALF = 0.5;
const FULL_SCORE = 100;
const TOP_SCORE = 99;

const sum = (ads: readonly PastAd[], read: (ad: PastAd) => number) => ads.reduce((total, ad) => total + read(ad), 0);

function side(before: Side, ads: readonly PastAd[], rate: number): Side {
  const spendPaise = sum(ads, (ad) => ad.spendPaise);
  return {
    ads: before.ads + ads.length,
    spendPaise: before.spendPaise + spendPaise,
    results: before.results + sum(ads, (ad) => ad.results),
    expected: before.expected + spendPaise * rate,
  };
}

function againstUsual({ results, expected }: Side): number {
  return (results + HALF) / (expected + HALF);
}

function scoreOf(lift: number): number {
  return Math.min(TOP_SCORE, Math.max(FULL_SCORE - TOP_SCORE, Math.round((FULL_SCORE * lift) / (1 + lift))));
}

function gradeOf(own: Side, others: Side): TraitScore | null {
  const fewestAds = Math.min(own.ads, others.ads);
  const fewestResults = Math.min(own.expected, others.expected);
  if (fewestAds < LIMITS.adScoreMinAds || fewestResults < LIMITS.adScoreMinResults) return null;
  const difference = Math.log(againstUsual(own) / againstUsual(others));
  const chance = 1 / own.expected + 1 / others.expected;
  const adToAd = AD_TO_AD_SPREAD ** 2 * (1 / own.ads + 1 / others.ads);
  const usual = USUAL_DIFFERENCE ** 2;
  const trust = usual / (usual + chance + adToAd);
  const centre = difference * trust;
  const reach = RANGE_WIDTH * Math.sqrt(usual * (1 - trust));
  const solid = fewestAds >= LIMITS.adScoreSolidAds && fewestResults >= LIMITS.adScoreSolidResults;
  return {
    score: scoreOf(Math.exp(centre)),
    low: scoreOf(Math.exp(centre - reach)),
    high: scoreOf(Math.exp(centre + reach)),
    strength: solid ? "solid" : "early",
  };
}

export function traitEvidence(history: readonly PastAd[], trait: Trait): TraitEvidence {
  const campaigns = new Map<string, PastAd[]>();
  for (const ad of history) {
    if (ad.spendPaise <= 0 || holds(ad.traits, trait) === null) continue;
    const known = campaigns.get(ad.campaign);
    if (known === undefined) campaigns.set(ad.campaign, [ad]);
    else known.push(ad);
  }
  let own = NO_SIDE;
  let others = NO_SIDE;
  let compared = 0;
  for (const ads of campaigns.values()) {
    const having = ads.filter((ad) => holds(ad.traits, trait) === true);
    const lacking = ads.filter((ad) => holds(ad.traits, trait) === false);
    if (having.length === 0 || lacking.length === 0) continue;
    const rate = sum(ads, (ad) => ad.results) / sum(ads, (ad) => ad.spendPaise);
    own = side(own, having, rate);
    others = side(others, lacking, rate);
    compared += 1;
  }
  const costPaise = own.results === 0 ? null : own.spendPaise / own.results;
  const known = costPaise !== null && others.results > 0 && others.expected > 0 && own.expected > 0;
  const likeForLike = known ? own.results / own.expected / (others.results / others.expected) : null;
  return {
    trait,
    ads: own.ads,
    otherAds: others.ads,
    campaigns: compared,
    results: Math.round(own.results),
    costPaise: costPaise === null ? null : Math.round(costPaise),
    otherCostPaise: costPaise === null || likeForLike === null ? null : Math.round(costPaise * likeForLike),
    score: gradeOf(own, others),
  };
}

export type Verdict = "better" | "worse" | "unclear";

export function verdictOf(score: Pick<TraitScore, "low" | "high">): Verdict {
  const usual = FULL_SCORE / 2;
  if (score.low > usual) return "better";
  return score.high < usual ? "worse" : "unclear";
}

export function rankTraits(history: readonly PastAd[]): readonly TraitEvidence[] {
  const seen = new Map(
    history
      .flatMap((ad) => traitList(ad.traits))
      .map((trait) => [`${trait.kind}:${trait.value}`, trait] satisfies [string, Trait]),
  );
  return [...seen.values()]
    .map((trait) => traitEvidence(history, trait))
    .toSorted((left, right) => (right.score?.score ?? -1) - (left.score?.score ?? -1) || right.ads - left.ads);
}

const scoreValue = z.number().int().min(0).max(FULL_SCORE);
const strengthSchema = z.enum(["early", "solid"]);
const partSchema = z.object({
  trait: traitSchema,
  score: scoreValue,
  ads: z.number().int().min(0),
  results: z.number().int().min(0),
});
const currentScoreSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("not_enough_history"), ads: z.number().int().min(0) }),
  z.object({
    kind: z.literal("graded"),
    score: scoreValue,
    low: scoreValue,
    high: scoreValue,
    strength: strengthSchema,
    result: z.enum(RESULT_KINDS),
    months: z.number().int().positive(),
    parts: z.array(partSchema).min(1),
  }),
]);
export type PreScore = z.infer<typeof currentScoreSchema> | { readonly kind: "older_method" };

export const preScoreSchema: z.ZodType<PreScore> = z.union([
  currentScoreSchema,
  z.object({ kind: z.literal("older_method") }),
  z.object({ kind: z.literal("scored") }).transform(() => ({ kind: "older_method" as const })),
]);

const logLift = (score: number) => Math.log(score / (FULL_SCORE - score));

function middle(scores: readonly number[]): number {
  const mean = scores.reduce((total, score) => total + logLift(score), 0) / scores.length;
  return scoreOf(Math.exp(mean));
}

export function preScore(input: {
  readonly history: readonly PastAd[];
  readonly result: ResultKind;
  readonly traits: AdTraits;
}): PreScore {
  const graded = traitList(input.traits).flatMap((trait) => {
    const evidence = traitEvidence(input.history, trait);
    return evidence.score === null ? [] : [{ ...evidence, score: evidence.score }];
  });
  if (graded.length === 0) return { kind: "not_enough_history", ads: input.history.length };
  return {
    kind: "graded",
    score: middle(graded.map(({ score }) => score.score)),
    low: middle(graded.map(({ score }) => score.low)),
    high: middle(graded.map(({ score }) => score.high)),
    strength: graded.every(({ score }) => score.strength === "solid") ? "solid" : "early",
    result: input.result,
    months: LIMITS.adScoreHistoryMonths,
    parts: graded.map(({ trait, ads, results, score }) => ({ trait, ads, results, score: score.score })),
  };
}

import {
  formatInr,
  LIMITS,
  rankTraits,
  TRAIT_KINDS,
  verdictOf,
  type AdOffer,
  type Display,
  type PastAd,
  type PreScore,
  type ResultKind,
  type Trait,
  type TraitEvidence,
  type TraitKind,
  type TraitScore,
} from "@citeladder/core";
import type { BadgeTone } from "@citeladder/ui";
import { ANGLE_LABELS, FORMAT_LABELS } from "./competitor-labels";
import { formatCount } from "./insights";

const KIND_NAMES: Readonly<Record<TraitKind, string>> = { format: "Format", angle: "Angle", offer: "Offer" };
const OFFER_NAMES: Readonly<Record<AdOffer, string>> = {
  percent_off: "Percent off",
  amount_off: "Amount off",
  bundle: "Bundle or free gift",
  free_delivery: "Free delivery",
  none: "No offer",
};
const RESULT_NAMES: Readonly<Record<ResultKind, { readonly one: string; readonly many: string }>> = {
  orders: { one: "order", many: "orders" },
  leads: { one: "lead", many: "leads" },
};
const VERDICTS = {
  better: { word: "Does better", tone: "positive" },
  worse: { word: "Does worse", tone: "negative" },
  unclear: { word: "No clear difference", tone: "neutral" },
} as const satisfies Readonly<Record<string, { word: string; tone: BadgeTone }>>;
const THIN = { word: "Too little data", tone: "neutral" } as const;
const NOT_MEASURED: Display = { kind: "absent", reason: "not_measured" };

export function traitName(trait: Trait): string {
  switch (trait.kind) {
    case "format":
      return FORMAT_LABELS[trait.value];
    case "angle":
      return ANGLE_LABELS[trait.value];
    case "offer":
      return OFFER_NAMES[trait.value];
    default: {
      const unreachable: never = trait;
      return unreachable;
    }
  }
}

export type WorkRow = {
  readonly key: string;
  readonly kind: string;
  readonly name: string;
  readonly verdict: { readonly word: string; readonly tone: BadgeTone };
  readonly score: string;
  readonly range: string | null;
  readonly ads: string;
  readonly results: Display;
  readonly cost: Display;
  readonly otherCost: Display;
};

export type WorksView = {
  readonly rows: readonly WorkRow[];
  readonly resultName: string;
  readonly costName: string;
  readonly meta: string;
  readonly notes: readonly string[];
};

const money = (paise: number | null): Display =>
  paise === null ? NOT_MEASURED : { kind: "shown", text: formatInr(paise) };

function rangeText({ low, high, strength }: TraitScore): string {
  const range = `${low} to ${high}`;
  return strength === "early" ? `${range}, early sign` : range;
}

function workRow(evidence: TraitEvidence): WorkRow {
  const { trait, score } = evidence;
  return {
    key: `${trait.kind}:${trait.value}`,
    kind: KIND_NAMES[trait.kind],
    name: traitName(trait),
    verdict: score === null ? THIN : VERDICTS[verdictOf(score)],
    score: score === null ? "Not scored" : String(score.score),
    range: score === null ? null : rangeText(score),
    ads: evidence.ads === 0 ? "None to compare" : `${formatCount(evidence.ads)} vs ${formatCount(evidence.otherAds)}`,
    results: evidence.ads === 0 ? NOT_MEASURED : { kind: "shown", text: formatCount(evidence.results) },
    cost: money(evidence.costPaise),
    otherCost: money(evidence.otherCostPaise),
  };
}

function coverage(ads: number): string {
  return ads < LIMITS.adScoreHistoryRows
    ? `${formatCount(ads)} Meta ads`
    : `Only the ${formatCount(ads)} Meta ads that spent the most`;
}

export function worksView(history: readonly PastAd[], result: ResultKind): WorksView | null {
  const ranked = rankTraits(history);
  if (ranked.length === 0) return null;
  const { one, many } = RESULT_NAMES[result];
  return {
    rows: TRAIT_KINDS.flatMap((kind) => ranked.filter(({ trait }) => trait.kind === kind)).map(workRow),
    resultName: `${many.slice(0, 1).toUpperCase()}${many.slice(1)}`,
    costName: `Cost per ${one}`,
    meta: `${coverage(history.length)}, last ${LIMITS.adScoreHistoryMonths} months`,
    notes: [
      `50 is this client's usual. Each ad is compared only with other ads in the same campaign, by the ${many} its spend brought. The range is where the score most likely sits.`,
      `A score needs at least ${LIMITS.adScoreMinAds} ads on each side, and enough spend on each side to expect ${LIMITS.adScoreMinResults} ${many}. It is an early sign until both sides have ${LIMITS.adScoreSolidAds} ads and ${LIMITS.adScoreSolidResults} expected ${many}.`,
      `${many.slice(0, 1).toUpperCase()}${many.slice(1)} are as Meta reports them. Angles and offers are read from each ad's own text. A score shows what went together with results, not what caused them.`,
    ],
  };
}

export type ScoreView = { readonly score: string; readonly basis: string };

export function scoreView(score: PreScore): ScoreView {
  switch (score.kind) {
    case "not_enough_history":
      return {
        score: "Too little data",
        basis: `${formatCount(score.ads)} past ${score.ads === 1 ? "ad" : "ads"}, and none of this ad's format, angle or offer can be compared yet`,
      };
    case "older_method":
      return { score: "Not scored", basis: "Added before creative scoring. Add the ad again to score it" };
    case "graded": {
      const parts = score.parts.map((part) => `${traitName(part.trait)} ${part.score} (${part.ads} ads)`).join(", ");
      const early = score.strength === "early" ? "Early sign, likely" : "Likely";
      return { score: String(score.score), basis: `${early} ${score.low} to ${score.high}. ${parts}` };
    }
    default: {
      const unreachable: never = score;
      return unreachable;
    }
  }
}

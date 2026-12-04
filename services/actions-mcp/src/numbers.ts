export type Mention = {
  readonly text: string;
  readonly candidates: readonly { readonly value: number; readonly tolerance: number }[];
};

const NUMBER = /(\d+(?:,\d+)*(?:\.\d+)?)(?:\s?(%|×|\p{L}+))?/dgu;
const CURRENCY_BEFORE = /(?:₹|\brs\.?|\binr)\s?$/iu;
const CURRENCY_LOOKBACK = 5;
const WORD_BEFORE = /[\p{L}\d.]/u;
const PERCENT = "%";

const LAKH = 1e5;
const CRORE = 1e7;
const MULTIPLIERS: Readonly<Record<string, number>> = {
  [PERCENT]: 1,
  "×": 1,
  x: 1,
  k: 1e3,
  l: LAKH,
  lakh: LAKH,
  lakhs: LAKH,
  cr: CRORE,
  crore: CRORE,
  crores: CRORE,
};

const MOVED_RATIO = 0.2;
const ROUNDED_SUFFIX_RATIO = 0.05;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

function mentionOf(text: string, match: RegExpExecArray): Mention | undefined {
  const currency = CURRENCY_BEFORE.exec(text.slice(Math.max(0, match.index - CURRENCY_LOOKBACK), match.index));
  if (currency === null && WORD_BEFORE.test(text.charAt(match.index - 1))) return undefined;
  const start = match.index - (currency?.[0].length ?? 0);
  const digits = (match[1] ?? "").replaceAll(",", "");
  const word = (match[2] ?? "").toLowerCase();
  const multiplier = MULTIPLIERS[word];
  const scale = multiplier ?? 1;
  const decimals = digits.split(".")[1]?.length ?? 0;
  const value = Number(digits) * scale;
  const halfUnit = (scale * 10 ** -decimals) / 2;
  const tolerance = scale > 1 ? Math.min(halfUnit, value * ROUNDED_SUFFIX_RATIO) : halfUnit;
  const rupees = currency !== null || scale >= LAKH;
  const end = multiplier === undefined ? (match.indices?.[1]?.[1] ?? match.index) : match.index + match[0].length;
  return {
    text: text.slice(start, end),
    candidates: [
      { value, tolerance },
      ...(rupees ? [{ value: value * 100, tolerance: tolerance * 100 }] : []),
      ...(word === PERCENT ? [{ value: value / 100, tolerance: tolerance / 100 }] : []),
    ],
  };
}

export function mentionsIn(text: string): readonly Mention[] {
  return [...text.matchAll(NUMBER)].flatMap((match) => mentionOf(text, match) ?? []);
}

function leaves(value: unknown, path: string): readonly (readonly [string, unknown])[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => leaves(item, `${path}[${index}]`));
  if (value !== null && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) => leaves(item, path === "" ? key : `${path}.${key}`));
  }
  return [[path, value]];
}

export function evidenceNumbers(evidence: unknown): readonly number[] {
  return leaves(evidence, "").flatMap(([, value]) => {
    if (typeof value === "number") return [Math.abs(value)];
    if (typeof value === "string") return mentionsIn(value).flatMap((mention) => mention.candidates[0]?.value ?? []);
    return [];
  });
}

export function unsourcedMentions(text: string, sourced: readonly number[]): readonly string[] {
  return mentionsIn(text)
    .filter(
      (mention) =>
        !mention.candidates.some(({ value, tolerance }) =>
          sourced.some((number) => Math.abs(number - value) <= tolerance + Number.EPSILON * Math.max(1, value)),
        ),
    )
    .map((mention) => mention.text);
}

function numberOf(value: unknown): number | undefined {
  if (typeof value === "number") return value;
  return typeof value === "string" && PLAIN_NUMBER.test(value) ? Number(value) : undefined;
}

function numericLeaves(value: unknown): ReadonlyMap<string, number> {
  return new Map(
    leaves(value, "").flatMap(([path, leaf]) => {
      const number = numberOf(leaf);
      return number === undefined ? [] : [[path, number] as const];
    }),
  );
}

export function numericValues(value: unknown): readonly number[] {
  return [...numericLeaves(value).values()].map(Math.abs);
}

export function evidenceMoved(previous: unknown, next: unknown): boolean {
  const before = numericLeaves(previous);
  return [...numericLeaves(next)].some(([path, now]) => {
    const then = before.get(path);
    if (then === undefined) return false;
    if (then === 0) return now !== 0;
    return Math.abs(now - then) / Math.abs(then) >= MOVED_RATIO;
  });
}

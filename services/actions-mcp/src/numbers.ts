export type Mention = {
  readonly text: string;
  readonly candidates: readonly { readonly value: number; readonly tolerance: number }[];
};

const NUMBER =
  /(?<![\p{L}\d.])(₹\s?|rs\.?\s?|inr\s?)?(\d+(?:,\d+)*(?:\.\d+)?)(\s?(?:%|×|x\b|crores?\b|cr\b|lakhs?\b|l\b|k\b))?/giu;

const LAKH = 1e5;
const MULTIPLIERS: Readonly<Record<string, number>> = {
  k: 1e3,
  l: LAKH,
  lakh: LAKH,
  lakhs: LAKH,
  cr: 1e7,
  crore: 1e7,
  crores: 1e7,
};

const MOVED_RATIO = 0.2;
const ROUNDED_SUFFIX_RATIO = 0.05;
const PLAIN_NUMBER = /^-?\d+(?:\.\d+)?$/;

function suffixOf(raw: string | undefined): string {
  return (raw ?? "").trim().toLowerCase();
}

export function mentionsIn(text: string): readonly Mention[] {
  return [...text.matchAll(NUMBER)].map((match) => {
    const digits = (match[2] ?? "").replaceAll(",", "");
    const suffix = suffixOf(match[3]);
    const multiplier = MULTIPLIERS[suffix] ?? 1;
    const decimals = digits.split(".")[1]?.length ?? 0;
    const value = Number(digits) * multiplier;
    const halfUnit = (multiplier * 10 ** -decimals) / 2;
    const tolerance = multiplier > 1 ? Math.min(halfUnit, value * ROUNDED_SUFFIX_RATIO) : halfUnit;
    const rupees = match[1] !== undefined || multiplier >= LAKH;
    const candidates = [
      { value, tolerance },
      ...(rupees ? [{ value: value * 100, tolerance: tolerance * 100 }] : []),
      ...(suffix === "%" ? [{ value: value / 100, tolerance: tolerance / 100 }] : []),
    ];
    return { text: match[0].trim(), candidates };
  });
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

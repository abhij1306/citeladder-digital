export type RateSample = { readonly sessions: number; readonly conversions: number };

export type RateComparison = {
  readonly baseRate: number;
  readonly rate: number;
  readonly difference: number;
  readonly low: number;
  readonly high: number;
  readonly pValue: number;
};

export const SIGNIFICANCE = 0.05;
const Z_CONFIDENCE = 1.959964;
const Z_POWER = 0.841621;
const MIN_CELL = 5;

function upperTail(z: number): number {
  const t = 1 / (1 + 0.2316419 * z);
  const density = Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
  const series = [0.31938153, -0.356563782, 1.781477937, -1.821255978, 1.330274429];
  return density * series.reduce((sum, factor, index) => sum + factor * t ** (index + 1), 0);
}

export function twoSidedPValue(z: number): number {
  return Math.min(1, 2 * upperTail(Math.abs(z)));
}

function wilson(sample: RateSample): { readonly low: number; readonly high: number } {
  const { sessions: n } = sample;
  const p = sample.conversions / n;
  const square = Z_CONFIDENCE ** 2;
  const centre = p + square / (2 * n);
  const margin = Z_CONFIDENCE * Math.sqrt((p * (1 - p)) / n + square / (4 * n * n));
  const scale = 1 + square / n;
  return { low: (centre - margin) / scale, high: (centre + margin) / scale };
}

function valid(sample: RateSample): boolean {
  return sample.sessions > 0 && sample.conversions >= 0 && sample.conversions <= sample.sessions;
}

export function enoughToCompare(base: RateSample, other: RateSample): boolean {
  if (!valid(base) || !valid(other)) return false;
  const pooled = (base.conversions + other.conversions) / (base.sessions + other.sessions);
  const smallest = Math.min(base.sessions, other.sessions);
  return smallest * pooled >= MIN_CELL && smallest * (1 - pooled) >= MIN_CELL;
}

export function compareRates(base: RateSample, other: RateSample): RateComparison | null {
  if (!enoughToCompare(base, other)) return null;
  const baseRate = base.conversions / base.sessions;
  const rate = other.conversions / other.sessions;
  const pooled = (base.conversions + other.conversions) / (base.sessions + other.sessions);
  const error = Math.sqrt(pooled * (1 - pooled) * (1 / base.sessions + 1 / other.sessions));
  const difference = rate - baseRate;
  const before = wilson(base);
  const after = wilson(other);
  return {
    baseRate,
    rate,
    difference,
    low: difference - Math.sqrt((rate - after.low) ** 2 + (before.high - baseRate) ** 2),
    high: difference + Math.sqrt((after.high - rate) ** 2 + (baseRate - before.low) ** 2),
    pValue: twoSidedPValue(difference / error),
  };
}

export function sessionsNeededPerSide(input: {
  readonly baseRate: number;
  readonly relativeLift: number;
}): number | null {
  const { baseRate } = input;
  const target = baseRate * (1 + input.relativeLift);
  if (baseRate <= 0 || target <= 0 || target >= 1 || target === baseRate) return null;
  const spread = baseRate * (1 - baseRate) + target * (1 - target);
  return Math.ceil(((Z_CONFIDENCE + Z_POWER) ** 2 * spread) / (target - baseRate) ** 2);
}

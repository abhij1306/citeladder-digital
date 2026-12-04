export type Rng = {
  readonly next: () => number;
  readonly between: (low: number, high: number) => number;
  readonly int: (below: number) => number;
};

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    between: (low, high) => low + (high - low) * next(),
    int: (below) => Math.floor(next() * below),
  };
}

export function splitInt(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (weights.length === 0 || sum <= 0) return weights.map(() => 0);
  const raw = weights.map((weight) => (total * weight) / sum);
  const parts = raw.map(Math.floor);
  const remainder = total - parts.reduce((acc, part) => acc + part, 0);
  const order = raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .toSorted((left, right) => right.fraction - left.fraction || left.index - right.index);
  for (const { index } of order.slice(0, remainder)) parts[index] = (parts[index] ?? 0) + 1;
  return parts;
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = rng.int(i + 1);
    const swap = out[i];
    const other = out[j];
    if (swap === undefined || other === undefined) continue;
    out[i] = other;
    out[j] = swap;
  }
  return out;
}

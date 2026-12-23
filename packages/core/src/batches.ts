import { LIMITS } from "./limits.ts";

export function chunksOf<T>(rows: readonly T[], size: number = LIMITS.writeBatchRows): T[][] {
  return Array.from({ length: Math.ceil(rows.length / size) }, (_, at) => rows.slice(at * size, (at + 1) * size));
}

export function inBatches<T, R>(
  rows: readonly T[],
  write: (batch: T[]) => Promise<readonly R[]>,
  size?: number,
): Promise<R[]> {
  return chunksOf(rows, size).reduce<Promise<R[]>>(async (previous, batch) => {
    const results = await previous;
    results.push(...(await write(batch)));
    return results;
  }, Promise.resolve([]));
}

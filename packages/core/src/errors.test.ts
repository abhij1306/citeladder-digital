import { describe, expect, it } from "vitest";
import { chunksOf, inBatches } from "./batches.ts";
import { describeError } from "./errors.ts";
import { LIMITS } from "./limits.ts";

describe("describeError", () => {
  it("prefers the cause, which names the database problem, over the failed query text", () => {
    const error = new Error(`Failed query: insert ${"x".repeat(200_000)}`, { cause: new Error("deadlock detected") });
    expect(describeError(error)).toBe("deadlock detected");
  });

  it("falls back to the message when the cause has none, and clips it", () => {
    const error = new Error("y".repeat(200_000), { cause: new AggregateError([]) });
    expect(describeError(error)).toHaveLength(LIMITS.errorChars);
    expect(describeError(new TypeError(""))).toBe("TypeError");
    expect(describeError("plain text")).toBe("plain text");
  });
});

describe("inBatches", () => {
  it("writes every row once, in order, one bounded batch at a time", async () => {
    const rows = Array.from({ length: LIMITS.writeBatchRows * 2 + 1 }, (_, index) => index);
    const sizes: number[] = [];
    const written = await inBatches(rows, (batch) => {
      sizes.push(batch.length);
      return Promise.resolve(batch);
    });
    expect(written).toEqual(rows);
    expect(sizes).toEqual([LIMITS.writeBatchRows, LIMITS.writeBatchRows, 1]);
    expect(chunksOf([], 5)).toEqual([]);
  });
});

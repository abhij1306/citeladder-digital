import { describe, expect, it } from "vitest";
import { fetchWithRetry, MAX_RETRY_DELAY_MS } from "./http.ts";

describe("fetchWithRetry", () => {
  it("honours Retry-After up to a minute", async () => {
    const waits: number[] = [];
    let attempts = 0;
    const fetcher = async () => {
      attempts += 1;
      const headers = attempts === 1 ? { "retry-after": "3600" } : { "retry-after": "2" };
      return attempts < 3 ? new Response(null, { status: 429, headers }) : new Response("{}", { status: 200 });
    };
    const policy = { attempts: 4, baseDelayMs: 1, sleep: (ms: number) => Promise.resolve(void waits.push(ms)) };
    const response = await fetchWithRetry(fetcher, { url: "http://platform.test/items/1", init: {} }, policy);
    expect(response.status).toBe(200);
    expect(waits).toEqual([MAX_RETRY_DELAY_MS, 2_000]);
  });
});

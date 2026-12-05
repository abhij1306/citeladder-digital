import { createLogger } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { NO_WAIT } from "../kit/testing.ts";
import { citeladderHealth, citeladderHttpFromEnv, visibilityRun } from "./adapter.ts";

const ORIGIN = "http://mocks.test";
const ENV = { CITELADDER_BASE_URL: `${ORIGIN}/citeladder`, CITELADDER_API_TOKEN: "test-citeladder-token" };

function setup(env: NodeJS.ProcessEnv = ENV) {
  const app = createApp();
  const requests: { url: URL; auth: string | null }[] = [];
  const http = citeladderHttpFromEnv(env, {
    fetch: async (url, init) => {
      requests.push({ url: new URL(url), auth: new Headers(init?.headers).get("authorization") });
      return app.request(url, init);
    },
    logger: createLogger("citeladder-test", () => undefined),
    retry: NO_WAIT,
  });
  return { http, requests };
}

describe("CiteLadder adapter contract (mock visibility API)", () => {
  it("is not configured without a base URL or token", () => {
    expect(setup({ CITELADDER_BASE_URL: ENV.CITELADDER_BASE_URL }).http).toBeNull();
    expect(setup({ CITELADDER_API_TOKEN: "token" }).http).toBeNull();
  });

  it("reads the latest run's topic rates with the bearer token", async () => {
    const { http, requests } = setup();
    if (http === null) throw new Error("not configured");
    const run = await visibilityRun({ http, projectId: "demo_home_textiles" }, null);
    expect(run?.week).toBe("2026-11-30");
    expect(run?.topics[0]).toEqual({
      topic: "bed cover sets",
      mentionRate: 0.5,
      ownedCitationRate: 0.3,
      topCompetitor: "Rival Linen Co",
      competitorRate: 0.6,
    });
    expect(requests.map((request) => [request.url.pathname, request.auth])).toEqual([
      ["/citeladder/v1/projects/demo_home_textiles/visibility", "Bearer test-citeladder-token"],
    ]);
  });

  it("reads an earlier week and answers null for a week with no run", async () => {
    const { http } = setup();
    if (http === null) throw new Error("not configured");
    const cfg = { http, projectId: "demo_home_textiles" };
    expect((await visibilityRun(cfg, "2026-11-23"))?.week).toBe("2026-11-23");
    expect(await visibilityRun(cfg, "2026-11-16")).toBeNull();
  });

  it("reports an unknown project or one with no run as down, and reads it as no run", async () => {
    const { http } = setup();
    if (http === null) throw new Error("not configured");
    expect(await citeladderHealth({ http, projectId: "demo_home_textiles" })).toEqual({
      kind: "ok",
      detail: "project demo_home_textiles: latest run 2026-11-30",
    });
    expect(await citeladderHealth({ http, projectId: "missing" })).toEqual({
      kind: "down",
      reason: "CiteLadder project missing is unknown or has no completed run yet",
    });
    expect(await visibilityRun({ http, projectId: "missing" }, null)).toBeNull();
  });
});

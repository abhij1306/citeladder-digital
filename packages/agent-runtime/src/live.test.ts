import { randomUUID } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { createManagedAgentsRuntime } from "./managed.ts";

const apiKey = process.env["ANTHROPIC_API_KEY"]?.trim() ?? "";
const publicMocks = process.env["LIVE_MOCKS_PUBLIC_URL"]?.trim() ?? "";
const LIVE_TIMEOUT_MS = 600_000;

describe.skipIf(apiKey === "" || publicMocks === "")("@live ManagedAgentsRuntime smoke", () => {
  it(
    "runs one session against the public mock CiteLadder MCP server",
    async () => {
      const runtime = createManagedAgentsRuntime({
        client: new Anthropic({ apiKey }),
        secret: randomUUID() + randomUUID(),
        logger: createLogger("live-test"),
        agentNamePrefix: "citeladder-live",
        maxRunSeconds: 300,
      });
      const result = await runtime.runCheck({
        clientId: "demo_home_textiles",
        runId: randomUUID(),
        checkKey: "paid_vs_ai_answers",
        instructions:
          "Smoke test. Call citeladder.visibility once with no arguments, then end your turn. Make no other calls.",
        tools: [
          {
            server: "citeladder",
            url: new URL("mcp/citeladder", publicMocks.endsWith("/") ? publicMocks : `${publicMocks}/`).href,
          },
        ],
        tokenBudget: 30_000,
        context: { purpose: "smoke test" },
      });
      expect(result.status).toBe("ok");
      expect(result.tokensIn).toBeGreaterThan(0);
      expect(result.transcriptRef).toMatch(/^managed:sesn_/);
    },
    LIVE_TIMEOUT_MS,
  );
});

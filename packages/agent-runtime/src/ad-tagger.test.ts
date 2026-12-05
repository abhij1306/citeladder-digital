import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { adTaggerFromEnv, claudeTagger, rulesTagger } from "./ad-tagger.ts";

const SECRET = "x".repeat(48);

function answering(text: string) {
  const requests: unknown[] = [];
  const client = new Anthropic({
    apiKey: "test-key",
    maxRetries: 0,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return new Response(
        JSON.stringify({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: "claude-sonnet-5-5",
          content: [{ type: "text", text }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 10, output_tokens: 10 },
        }),
        { headers: { "content-type": "application/json" } },
      );
    },
  });
  return { client, requests };
}

describe("competitor ad tagging", () => {
  it("tags with Claude through structured output and keeps tags within their limits", async () => {
    const { client, requests } = answering(
      JSON.stringify({
        angles: ["quality", "social_proof"],
        offer: null,
        product_category: "bed cover sets",
        hook: `Rated 4.8 by 12,000 homes ${"and more ".repeat(30)}`,
      }),
    );
    const tags = await claudeTagger(client, "claude-sonnet-5-5").tag({
      copyText: "Rated 4.8 by 12,000 homes: percale bed cover sets.",
      format: "image",
    });
    expect(tags.angles).toEqual(["quality", "social_proof"]);
    expect(tags.product_category).toBe("bed cover sets");
    expect(tags.hook?.length).toBeLessThanOrEqual(120);
    expect(requests[0]).toMatchObject({
      model: "claude-sonnet-5-5",
      output_config: { format: { type: "json_schema" } },
    });
  });

  it("refuses an answer that is not the tag shape", async () => {
    const { client } = answering(JSON.stringify({ angles: ["luxury"] }));
    await expect(claudeTagger(client, "m").tag({ copyText: "Silk.", format: null })).rejects.toThrow();
  });

  it("tags by keyword without a model: angles, offer and hook from the copy", async () => {
    await expect(
      rulesTagger.tag({
        copyText: "Winter quilts at flat 30% off: light, warm and machine washable.",
        format: "image",
      }),
    ).resolves.toEqual({
      angles: ["price"],
      offer: "flat 30% off",
      product_category: null,
      hook: "Winter quilts at flat 30% off:",
    });
    const proof = await rulesTagger.tag({
      copyText: "Loved by 5,000 new parents: the softest first gift set.",
      format: null,
    });
    expect(proof.angles).toEqual(["gifting", "social_proof"]);
  });

  it("uses Claude only when the agent runtime is managed", () => {
    expect(adTaggerFromEnv({ MCP_RUN_TOKEN_SECRET: SECRET }).kind).toBe("rules");
    expect(adTaggerFromEnv({ MCP_RUN_TOKEN_SECRET: SECRET, ANTHROPIC_API_KEY: "k" }).kind).toBe("claude");
    expect(adTaggerFromEnv({ MCP_RUN_TOKEN_SECRET: SECRET, ANTHROPIC_API_KEY: "k", AGENT_RUNTIME: "fake" }).kind).toBe(
      "rules",
    );
  });
});

import type { ConnectedGenerator } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import type { Fetch } from "../kit/index.ts";
import { adAssetKey } from "../asset-store/index.ts";
import { GeneratorError, mediaGenerator } from "./index.ts";

const ORIGIN = "http://mocks.test";
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47];
const caps = { monthly_count_cap: 10, monthly_paise_cap: 100_000, cost_per_generation_paise: 5_000 };
const api: ConnectedGenerator = {
  kind: "api",
  endpoint: `${ORIGIN}/media`,
  model: "mock-image-1",
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  ...caps,
};
const mcp: ConnectedGenerator = {
  kind: "mcp",
  endpoint: `${ORIGIN}/media/mcp`,
  tool: "generate_image",
  model: "mock-mcp-image",
  secret_ref: "MEDIA_GENERATOR_TOKEN",
  ...caps,
};

function mockFetch(): { fetch: Fetch; auth: string[] } {
  const app = createApp();
  const auth: string[] = [];
  return {
    auth,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      auth.push(request.headers.get("authorization") ?? "");
      return app.fetch(request);
    },
  };
}

describe("media generators", () => {
  it.each([api, mcp])("$kind returns PNG candidates and sends the stored credential", async (config) => {
    const mock = mockFetch();
    const generator = mediaGenerator(config, { secret: "secret-1", fetch: mock.fetch });
    const candidates = await generator.generate({ prompt: "A cotton quilt in morning light", count: 2 });
    expect(candidates).toHaveLength(2);
    for (const candidate of candidates) {
      expect(candidate.contentType).toBe("image/png");
      expect([...candidate.body.slice(0, 4)]).toEqual(PNG_SIGNATURE);
    }
    expect(Buffer.from(candidates[0]?.body ?? []).equals(Buffer.from(candidates[1]?.body ?? []))).toBe(false);
    expect(new Set(mock.auth)).toEqual(new Set(["Bearer secret-1"]));
    expect(generator.model).toBe(config.model);
  });

  it("fails with a typed error when the provider refuses", async () => {
    const mock = mockFetch();
    const refusing: Fetch = async (input, init) =>
      mock.fetch(input, { ...init, headers: { "content-type": "application/json" } });
    await expect(
      mediaGenerator(api, { secret: "secret-1", fetch: refusing }).generate({ prompt: "quilt", count: 1 }),
    ).rejects.toThrow(GeneratorError);
  });

  it("stores ad assets under their own prefix per client", () => {
    expect(adAssetKey({ clientId: "demo_home_textiles", assetId: "0a5d1b8e-1111", contentType: "image/png" })).toBe(
      "ad-assets/demo_home_textiles/0a5d1b8e-1111.png",
    );
  });
});

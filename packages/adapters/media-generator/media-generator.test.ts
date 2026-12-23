import { LIMITS, type ConnectedGenerator } from "@citeladder/core";
import { createApp } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import type { Fetch } from "../kit/index.ts";
import { adAssetKey } from "../asset-store/index.ts";
import { GeneratorError, mediaGenerator, type Candidate } from "./index.ts";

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

const runway: Extract<ConnectedGenerator, { kind: "runway" }> = {
  kind: "runway",
  endpoint: `${ORIGIN}/media/runway`,
  model: "gen4.5",
  seconds: 5,
  secret_ref: "MEDIA_GENERATOR_API_KEY",
  ...caps,
};
const noWait = () => Promise.resolve();

function clock() {
  let at = 0;
  return {
    now: () => at,
    sleep: (ms: number) => {
      at += ms;
      return Promise.resolve();
    },
  };
}

type Film = { readonly fetch: Fetch; readonly startImage: Candidate | null };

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
    const generator = mediaGenerator(config, { secret: "secret-1", fetch: mock.fetch, sleep: noWait, now: Date.now });
    const candidates = await generator.generate({
      prompt: "A cotton quilt in morning light",
      count: 2,
      startImage: null,
    });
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
      mediaGenerator(api, { secret: "secret-1", fetch: refusing, sleep: noWait, now: Date.now }).generate({
        prompt: "quilt",
        count: 1,
        startImage: null,
      }),
    ).rejects.toThrow(GeneratorError);
  });

  const film = (prompt: string, { fetch = mockFetch().fetch, startImage = null }: Partial<Film> = {}) =>
    mediaGenerator(runway, { secret: "secret-1", fetch, ...clock() }).generate({ prompt, count: 1, startImage });

  it("makes one Runway video from words or a picture and keeps the key away from the file host", async () => {
    const mock = mockFetch();
    const startImage = { body: new Uint8Array(PNG_SIGNATURE), contentType: "image/png" as const };
    for (const start of [null, startImage]) {
      const made = await film("A quilt moves in the wind", { fetch: mock.fetch, startImage: start });
      expect(made.map((candidate) => candidate.contentType)).toEqual(["video/mp4"]);
    }
    expect(new Set(mock.auth)).toEqual(new Set(["Bearer secret-1", ""]));
  });

  it("says when Runway refuses, still charges, never finishes or rejects the key", async () => {
    await expect(film("unsafe scene")).rejects.toMatchObject({
      shown:
        "Runway's content check refused this video. Change the direction and try again. Runway still charged 60 credits.",
    });
    await expect(film("never ends")).rejects.toMatchObject({ shown: expect.stringContaining("10 minutes") });
    const mock = mockFetch();
    const noKey: Fetch = (input, init) => mock.fetch(input, { ...init, headers: {} });
    await expect(film("quilt", { fetch: noKey })).rejects.toMatchObject({
      shown: expect.stringContaining("did not accept the API key"),
    });
  });

  it("says a late video may still be running when Runway does not cancel it", async () => {
    const mock = mockFetch();
    const stuck: Fetch = (input, init) =>
      init?.method === "DELETE" ? Promise.resolve(new Response(null, { status: 500 })) : mock.fetch(input, init);
    await expect(film("never ends", { fetch: stuck })).rejects.toMatchObject({
      shown: expect.stringContaining("could not be cancelled"),
    });
  });

  it("gives up ten minutes after the start even when every status read is slow", async () => {
    const mock = mockFetch();
    const time = clock();
    let reads = 0;
    const slow: Fetch = async (input, init) => {
      if (init?.method !== "GET" || !input.toString().includes("/tasks/")) return mock.fetch(input, init);
      reads += 1;
      await time.sleep(30_000);
      return new Response(null, { status: 503 });
    };
    const generator = mediaGenerator(runway, { secret: "secret-1", fetch: slow, ...time });
    await expect(generator.generate({ prompt: "quilt", count: 1, startImage: null })).rejects.toMatchObject({
      shown: expect.stringContaining("10 minutes"),
    });
    expect(reads).toBeLessThan(20);
  });

  it("stops reading a video that passes the size limit without saying its size", async () => {
    const mock = mockFetch();
    const chunk = new Uint8Array(LIMITS.adAssetBytes / 4);
    let sent = 0;
    const endless: Fetch = (input, init) => {
      if (!input.toString().includes("/output/")) return mock.fetch(input, init);
      const body = new ReadableStream<Uint8Array>({
        pull: (controller) => {
          sent += 1;
          controller.enqueue(chunk);
        },
      });
      return Promise.resolve(new Response(body));
    };
    await expect(film("quilt", { fetch: endless })).rejects.toMatchObject({
      shown: "The video is too large to store here.",
    });
    expect(sent).toBeLessThan(10);
  });

  it("rides out a failed status read and a failed download without starting a second video", async () => {
    const mock = mockFetch();
    const failed = new Set<string>();
    const starts: string[] = [];
    const flaky: Fetch = (input, init) => {
      const url = input.toString();
      if (init?.method === "POST") starts.push(url);
      const part = ["/tasks/", "/output/"].find((piece) => url.includes(piece) && !failed.has(piece));
      if (part === undefined) return mock.fetch(input, init);
      failed.add(part);
      return Promise.resolve(new Response(null, { status: 503 }));
    };
    expect(await film("quilt", { fetch: flaky })).toHaveLength(1);
    expect(failed.size).toBe(2);
    expect(starts).toHaveLength(1);
  });

  it("stores ad assets under their own prefix per client", () => {
    expect(adAssetKey({ clientId: "demo_home_textiles", assetId: "0a5d1b8e-1111", contentType: "image/png" })).toBe(
      "ad-assets/demo_home_textiles/0a5d1b8e-1111.png",
    );
  });
});

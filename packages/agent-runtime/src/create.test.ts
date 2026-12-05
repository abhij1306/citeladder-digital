import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { bindTools, chooseRuntime, createRuntime, mcpServerUrls } from "./create.ts";

const logger = createLogger("test", () => undefined);
const secret = "c".repeat(32);

describe("runtime selection", () => {
  it("defaults to fake without an API key and to managed with one", () => {
    expect(chooseRuntime({ AGENT_RUNTIME: undefined, ANTHROPIC_API_KEY: undefined })).toBe("fake");
    expect(chooseRuntime({ AGENT_RUNTIME: undefined, ANTHROPIC_API_KEY: "key" })).toBe("managed");
    expect(chooseRuntime({ AGENT_RUNTIME: "fake", ANTHROPIC_API_KEY: "key" })).toBe("fake");
  });

  it("refuses managed without a key and the unbuilt sdk runtime", () => {
    expect(() => chooseRuntime({ AGENT_RUNTIME: "managed", ANTHROPIC_API_KEY: undefined })).toThrow(
      /needs ANTHROPIC_API_KEY/,
    );
    expect(() => chooseRuntime({ AGENT_RUNTIME: "sdk", ANTHROPIC_API_KEY: "key" })).toThrow(/not built/);
  });

  it("builds the runtime the environment names, treating an empty key as unset", () => {
    const env = { MCP_RUN_TOKEN_SECRET: secret, ANTHROPIC_API_KEY: "" };
    expect(createRuntime({ env, logger, fakeScripts: () => undefined }).kind).toBe("fake");
    expect(
      createRuntime({ env: { ...env, ANTHROPIC_API_KEY: "key" }, logger, fakeScripts: () => undefined }).kind,
    ).toBe("managed");
  });

  it("refuses a short run token secret", () => {
    expect(() =>
      createRuntime({ env: { MCP_RUN_TOKEN_SECRET: "short" }, logger, fakeScripts: () => undefined }),
    ).toThrow();
  });
});

describe("MCP server URLs", () => {
  it("points platform servers at the mock server and ours at the ports the services listen on", () => {
    expect(mcpServerUrls({}).actions).toBe("http://localhost:8080/mcp");
    expect(mcpServerUrls({ ACTIONS_MCP_PORT: "4100", WAREHOUSE_MCP_PORT: "4101", MOCKS_BASE_URL: "" })).toEqual({
      actions: "http://localhost:4100/mcp",
      warehouse: "http://localhost:4101/mcp",
      google_ads: "http://localhost:4010/mcp/google-ads",
      meta_ads: "http://localhost:4010/mcp/meta-ads",
      ga4: "http://localhost:4010/mcp/ga4",
      citeladder: "http://localhost:4010/mcp/citeladder",
    });
  });

  it("takes explicit URLs, such as the official servers after handover", () => {
    const urls = mcpServerUrls({
      MOCKS_BASE_URL: "http://mocks:4010/",
      ACTIONS_MCP_URL: "https://actions.example.test/mcp",
      GA4_MCP_URL: "https://ga4.example.test/mcp",
    });
    expect(urls.actions).toBe("https://actions.example.test/mcp");
    expect(urls.ga4).toBe("https://ga4.example.test/mcp");
    expect(urls.meta_ads).toBe("http://mocks:4010/mcp/meta-ads");
    expect(bindTools(["warehouse", "actions", "warehouse"], urls)).toEqual([
      { server: "warehouse", url: urls.warehouse },
      { server: "actions", url: urls.actions },
    ]);
  });

  it("routes platform servers through the gateway and never to the mocks in production", () => {
    const urls = mcpServerUrls({ PLATFORM_MCP_URL: "https://mcp.example.test/platform", NODE_ENV: "production" });
    expect(urls.google_ads).toBe("https://mcp.example.test/platform/google-ads/mcp");
    expect(urls.citeladder).toBe("https://mcp.example.test/platform/citeladder/mcp");
    expect(mcpServerUrls({ PLATFORM_MCP_URL: "http://platform-mcp:8080/" }).meta_ads).toBe(
      "http://platform-mcp:8080/meta-ads/mcp",
    );
    expect(() => mcpServerUrls({ NODE_ENV: "production", MOCKS_BASE_URL: "http://mocks:4010" })).toThrow(
      /PLATFORM_MCP_URL is not set/,
    );
    expect(() =>
      mcpServerUrls({
        NODE_ENV: "production",
        PLATFORM_MCP_URL: "https://mcp.example.test/platform",
        GA4_MCP_URL: "https://elsewhere.example.test/mcp",
      }),
    ).toThrow(/dev only/);
  });
});

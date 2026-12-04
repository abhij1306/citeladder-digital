import { describe, expect, it } from "vitest";
import { parseIngestEnv } from "./env.ts";

const CONNECTIONS = { demo_home_textiles: { shopify: ["6f1c9a9e-4f53-4f5e-9b7f-0a5f0d7d8c11"] } };
const AIRBYTE = {
  INGEST_MODE: "airbyte",
  AIRBYTE_API_BASE: "http://airbyte.internal:8000/api/public/v1",
  AIRBYTE_CLIENT_ID: "client",
  AIRBYTE_CLIENT_SECRET: "secret",
  AIRBYTE_CONNECTIONS: JSON.stringify(CONNECTIONS),
};

describe("ingest mode from env", () => {
  it("defaults to the fixture loader", () => {
    expect(parseIngestEnv({})).toEqual({ INGEST_MODE: "fixture" });
    expect(parseIngestEnv({ INGEST_MODE: "" })).toEqual({ INGEST_MODE: "fixture" });
    expect(parseIngestEnv({ INGEST_MODE: "fixture", AIRBYTE_CONNECTIONS: "ignored" })).toEqual({
      INGEST_MODE: "fixture",
    });
  });

  it("selects Airbyte with its base URL, credentials and connections per client and target", () => {
    expect(parseIngestEnv(AIRBYTE)).toEqual({ ...AIRBYTE, AIRBYTE_CONNECTIONS: CONNECTIONS });
  });

  it("refuses an incomplete or malformed Airbyte setup", () => {
    expect(() => parseIngestEnv({ ...AIRBYTE, AIRBYTE_CLIENT_SECRET: "" })).toThrow();
    expect(() => parseIngestEnv({ ...AIRBYTE, AIRBYTE_CONNECTIONS: "{not json" })).toThrow("must be JSON");
    expect(() =>
      parseIngestEnv({ ...AIRBYTE, AIRBYTE_CONNECTIONS: JSON.stringify({ demo: { shopify: ["not-a-uuid"] } }) }),
    ).toThrow();
    expect(() => parseIngestEnv({ INGEST_MODE: "csv" })).toThrow();
  });
});

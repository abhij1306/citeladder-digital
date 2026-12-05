import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIRBYTE_SOURCES } from "@citeladder/core";
import { airbyteStreams, demoData } from "@citeladder/mocks-server/airbyte";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { connectClient, defaultTemplateDir, parseConnectArgs } from "./airbyte-connect.ts";
import { MissingTemplateValuesError, renderTemplate, sourceTemplateSchema } from "./airbyte-setup.ts";
import { fakeAirbyte } from "./testing/fake-airbyte.ts";

const WORKSPACE = "0b3a4f8e-58a1-4c7c-9f55-2a1e5b0d6e21";
const VALUES = join(defaultTemplateDir(), "values.example.json");
const env = { AIRBYTE_WORKSPACE_ID: WORKSPACE };

async function template(source: string) {
  return sourceTemplateSchema.parse(JSON.parse(await readFile(join(defaultTemplateDir(), `${source}.json`), "utf8")));
}

describe("Airbyte connection templates", () => {
  it.each(AIRBYTE_SOURCES)("%s syncs exactly the streams the raw readers and fixtures use", async (source) => {
    const streams = airbyteStreams(demoData(), source).map((stream) => stream.stream);
    expect((await template(source)).streams.map((stream) => stream.name).sort()).toEqual([...streams].sort());
  });

  it("fills whole-value placeholders with typed values and inlines the rest", () => {
    const rendered = renderTemplate(
      { port: "{{port}}", ids: "{{ids}}", start: "{{day}}T00:00:00Z", nested: [{ schema: "{{schema}}" }] },
      { port: 5432, ids: ["1", "2"], day: "2025-01-01", schema: "raw_demo" },
    );
    expect(rendered).toEqual({
      port: 5432,
      ids: ["1", "2"],
      start: "2025-01-01T00:00:00Z",
      nested: [{ schema: "raw_demo" }],
    });
  });

  it("refuses lists, objects and null inside text", () => {
    expect(() => renderTemplate({ start: "{{day}}T00:00:00Z" }, { day: null })).toThrow(
      "must be strings or numbers: day",
    );
    expect(() => renderTemplate({ ids: "act_{{ids}}" }, { ids: ["1"] })).toThrow("must be strings or numbers: ids");
  });

  it("names every missing value instead of sending a half-filled config", () => {
    expect(() => renderTemplate({ a: "{{one}}", b: ["{{two}} {{one}}"] }, {})).toThrow(
      new MissingTemplateValuesError(["one", "two"]),
    );
  });
});

describe("Airbyte connection provisioning", () => {
  it("creates the source, the client's raw destination and a manual connection that writes raw_<client>.<source>_raw__stream_*", async () => {
    const fake = fakeAirbyte();
    const args = parseConnectArgs(["--client", "demo_home_textiles", "--source", "shopify", "--values", VALUES]);
    const { provisioned, connections } = await connectClient(fake.client, { args, env });

    expect(provisioned.connection.created).toBe(true);
    expect(connections).toEqual({ demo_home_textiles: { shopify: [provisioned.connection.id] } });
    const [destination] = fake.stored("destinations");
    expect(destination?.body).toMatchObject({
      workspaceId: WORKSPACE,
      name: "citeladder raw_demo_home_textiles",
      configuration: {
        destinationType: "postgres",
        port: 55432,
        schema: "raw_demo_home_textiles",
        raw_data_schema: "raw_demo_home_textiles",
        disable_type_dedupe: true,
      },
    });
    expect(fake.stored("sources")[0]?.body).toMatchObject({
      configuration: { sourceType: "shopify", shop: "example-store", start_date: "2025-01-01" },
    });
    expect(fake.stored("connections")[0]?.body).toMatchObject({
      sourceId: provisioned.source.id,
      destinationId: provisioned.destination.id,
      namespaceDefinition: "custom_format",
      namespaceFormat: "shopify",
      schedule: { scheduleType: "manual" },
    });
  });

  it("is idempotent and adds a second source to the same client destination", async () => {
    const fake = fakeAirbyte(1);
    const connect = (source: string, current: string) =>
      connectClient(fake.client, {
        args: parseConnectArgs(["--client", "demo_home_textiles", "--source", source, "--values", VALUES]),
        env: { ...env, AIRBYTE_CONNECTIONS: current },
      });
    const first = await connect("facebook_marketing", "");
    const again = await connect("facebook_marketing", JSON.stringify(first.connections));
    const google = await connect("google_ads", JSON.stringify(again.connections));

    expect(again.provisioned.connection).toEqual({ id: first.provisioned.connection.id, created: false });
    expect(google.provisioned.destination.created).toBe(false);
    expect(google.connections).toEqual({
      demo_home_textiles: { ads: [first.provisioned.connection.id, google.provisioned.connection.id] },
    });
    expect(fake.stored("destinations")).toHaveLength(1);
    expect(fake.stored("sources").map((source) => source.body["configuration"])).toMatchObject([
      {
        sourceType: "facebook-marketing",
        account_ids: ["<ad account id without act_>"],
        start_date: "2025-01-01T00:00:00Z",
      },
      { sourceType: "google-ads" },
    ]);
  });

  it("applies rotated credentials to the existing source on a re-run", async () => {
    const fake = fakeAirbyte();
    const rotated = join(await mkdtemp(join(tmpdir(), "clpr25-values-")), "values.json");
    const values: unknown = JSON.parse(await readFile(VALUES, "utf8"));
    await writeFile(
      rotated,
      JSON.stringify({ ...z.record(z.string(), z.unknown()).parse(values), shopify_api_password: "rotated" }),
    );
    const run = (file: string) =>
      connectClient(fake.client, {
        args: parseConnectArgs(["--client", "demo_home_textiles", "--source", "shopify", "--values", file]),
        env,
      });
    const first = await run(VALUES);
    const second = await run(rotated);

    expect(second.provisioned.source).toEqual({ id: first.provisioned.source.id, created: false });
    expect(fake.stored("sources")).toHaveLength(1);
    expect(fake.stored("sources")[0]?.body).toMatchObject({
      configuration: { credentials: { api_password: "rotated" } },
    });
    expect(fake.calls.filter((call) => call.method === "PATCH").map((call) => call.path.split("/")[1])).toEqual([
      "sources",
      "destinations",
      "connections",
    ]);
  });

  it("refuses a client slug that cannot name a raw schema and a missing workspace", async () => {
    const fake = fakeAirbyte();
    const args = parseConnectArgs(["--client", "Demo Store", "--source", "shopify", "--values", VALUES]);
    await expect(connectClient(fake.client, { args, env })).rejects.toThrow();
    const ok = parseConnectArgs(["--client", "demo_home_textiles", "--source", "shopify", "--values", VALUES]);
    await expect(connectClient(fake.client, { args: ok, env: {} })).rejects.toThrow();
    expect(fake.calls.filter((call) => call.method === "POST" && call.path !== "/applications/token")).toEqual([]);
  });

  it("rejects unknown sources and flags", () => {
    expect(() => parseConnectArgs(["--client", "a", "--source", "tiktok", "--values", VALUES])).toThrow();
    expect(() => parseConnectArgs(["--client", "a", "--source", "shopify", "--values", VALUES, "--x"])).toThrow();
  });
});

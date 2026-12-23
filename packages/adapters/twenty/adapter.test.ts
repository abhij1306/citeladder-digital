import { createHash } from "node:crypto";
import { createLogger, LIMITS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { engineHttp } from "../kit/index.ts";
import { collect, loadScenarios, NO_WAIT, replay, replayHttp } from "../kit/testing.ts";
import { createSegment, twenty, twentyHttpFromEnv, updateConsent, type TwentyConfig } from "./adapter.ts";
import { matches, segmentRule } from "./filters.ts";
import { personRecordUrl, segmentViewUrl } from "./links.ts";

const BASE = "http://twenty.test";
const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));

function hashed(value: string): string {
  return createHash("sha256").update(value.toLowerCase()).digest("hex");
}

function setup(name: string) {
  const { http, replay } = replayHttp(
    { engine: "twenty", baseUrl: BASE, headers: { authorization: "Bearer twenty-key" } },
    scenario(name),
  );
  const cfg: TwentyConfig = { http, contactKey: hashed };
  return { cfg, replay };
}

const SEGMENTS = [
  {
    kind: "segment",
    segmentId: "email_subscribers",
    name: "Email subscribers",
    rule: { kind: "filters", filters: [{ field: "emailOptIn", subField: null, operand: "IS", value: "true" }] },
    size: 1,
  },
  {
    kind: "segment",
    segmentId: "wholesale_buyers",
    name: "Wholesale buyers",
    rule: {
      kind: "filters",
      filters: [{ field: "jobTitle", subField: null, operand: "CONTAINS", value: "wholesale" }],
    },
    size: 2,
  },
  {
    kind: "segment",
    segmentId: "recent_signups",
    name: "Recent signups",
    rule: { kind: "unsupported", reason: "operand IS_RELATIVE" },
    size: null,
  },
];

describe("Twenty adapter contract", () => {
  it("syncs people as hashed contacts with consent, segment memberships and segment sizes", async () => {
    const { cfg, replay } = setup("pull");
    const records = await collect(twenty.pull(cfg, new Date()));
    expect(records).toEqual([
      {
        kind: "contact",
        contactKey: hashed("meera.rao@example.test"),
        emailOptIn: false,
        waOptIn: true,
        consentAt: "2026-12-03T08:00:00.000Z",
        consentSource: "listmonk_unsubscribe",
        segments: [],
      },
      {
        kind: "contact",
        contactKey: hashed("asha@example.test"),
        emailOptIn: false,
        waOptIn: false,
        consentAt: "2026-12-01T10:00:00.000Z",
        consentSource: "listmonk_unsubscribe",
        segments: [],
      },
      {
        kind: "contact",
        contactKey: hashed("+919810000003"),
        emailOptIn: false,
        waOptIn: true,
        consentAt: "2026-11-15T09:00:00.000Z",
        consentSource: "whatsapp_keyword",
        segments: ["wholesale_buyers"],
      },
      {
        kind: "contact",
        contactKey: hashed("kabir.shah@example.test"),
        emailOptIn: false,
        waOptIn: false,
        consentAt: null,
        consentSource: null,
        segments: ["email_subscribers", "wholesale_buyers"],
      },
      ...SEGMENTS,
    ]);
    expect(replay.unused()).toEqual([]);
    expect(replay.calls[0]?.headers["authorization"]).toBe("Bearer twenty-key");
  });

  it("never emits an email address, phone number or name", async () => {
    const { cfg } = setup("pull");
    const text = JSON.stringify(await collect(twenty.pull(cfg, new Date())));
    expect(text).not.toMatch(/@|9810000|9876543210|Meera|Kabir|Asha|Nila/);
  });

  it("follows the people cursor across pages", async () => {
    const { cfg, replay } = setup("pull_paged");
    const records = await collect(twenty.pull(cfg, new Date()));
    expect(records.filter((record) => record.kind === "contact")).toHaveLength(4);
    expect(replay.unused()).toEqual([]);
  });

  it("fails instead of returning a partial list when people run past the page cap", async () => {
    const fresh = scenario("pull_paged").filter((exchange) => !exchange.path.startsWith("/rest/people"));
    const metadata = replay(BASE, fresh);
    const cfg: TwentyConfig = {
      http: engineHttp(
        { engine: "twenty", baseUrl: BASE, headers: {} },
        {
          fetch: (input, init) =>
            input.includes("/rest/people")
              ? Promise.resolve(
                  Response.json({ data: { people: [] }, pageInfo: { hasNextPage: true, endCursor: "next" } }),
                )
              : metadata.fetch(input, init),
          logger: createLogger("adapter-test", () => undefined),
          retry: NO_WAIT,
        },
      ),
      contactKey: hashed,
    };
    await expect(collect(twenty.pull(cfg, new Date()))).rejects.toThrow(
      `Twenty returned more than ${LIMITS.engineListPages} pages`,
    );
  });

  it("creates the consent fields in a fresh workspace before reading people", async () => {
    const { cfg, replay } = setup("pull_fresh_workspace");
    await expect(collect(twenty.pull(cfg, new Date()))).resolves.toEqual([]);
    const created = replay.calls.filter((call) => call.method === "POST").map((call) => call.body);
    expect(created).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "emailOptIn", type: "BOOLEAN", isNullable: true }),
        expect.objectContaining({ name: "whatsappOptIn", type: "BOOLEAN" }),
        expect.objectContaining({ name: "consentAt", type: "DATE_TIME" }),
        expect.objectContaining({ name: "consentSource", type: "TEXT" }),
      ]),
    );
    expect(replay.unused()).toEqual([]);
  });

  it("creates a segment as a people view with its filters, then reports it unchanged", async () => {
    const input = {
      name: "Buyers",
      filters: [
        { field: "jobTitle", operand: "CONTAINS" as const, value: "buyer" },
        { field: "emails", subField: "primaryEmail", operand: "IS_NOT_EMPTY" as const, value: "" },
      ],
      idempotencyKey: "act-seg-1",
    };
    const first = setup("create_segment");
    await expect(createSegment(first.cfg, input)).resolves.toEqual({ kind: "applied", ref: "buyers" });
    const posts = first.replay.calls.filter((call) => call.method === "POST");
    expect(posts.map((call) => [call.path, call.headers["idempotency-key"]])).toEqual([
      ["/rest/metadata/views", "act-seg-1"],
      ["/rest/metadata/viewFilters", "act-seg-1:0"],
      ["/rest/metadata/viewFilters", "act-seg-1:1"],
    ]);
    expect(posts[0]?.body).toMatchObject({ name: "Segment: Buyers", type: "TABLE" });
    expect(posts[2]?.body).toMatchObject({ operand: "IS_NOT_EMPTY", subFieldName: "primaryEmail" });
    const again = setup("create_segment_again");
    await expect(createSegment(again.cfg, input)).resolves.toEqual({ kind: "unchanged", ref: "buyers" });
    expect(again.replay.calls.every((call) => call.method === "GET")).toBe(true);
  });

  it("reports drift when a segment of that name has other filters, and refuses unknown fields", async () => {
    const drift = setup("create_segment_again");
    await expect(
      createSegment(drift.cfg, {
        name: "Buyers",
        filters: [{ field: "jobTitle", operand: "CONTAINS", value: "retail" }],
        idempotencyKey: "act-seg-2",
      }),
    ).resolves.toEqual({ kind: "drifted", note: "segment buyers already exists with other filters" });
    const unknown = setup("create_segment_again");
    await expect(
      createSegment(unknown.cfg, {
        name: "Shoe size",
        filters: [{ field: "shoeSize", operand: "IS", value: "9" }],
        idempotencyKey: "act-seg-3",
      }),
    ).resolves.toEqual({ kind: "refused", note: "Twenty people have no field shoeSize" });
  });
});

describe("Twenty consent updates", () => {
  const optOut = {
    match: { kind: "email" as const, email: "Meera.Rao@example.test" },
    channel: "email" as const,
    optIn: false,
    source: "listmonk_unsubscribe",
    at: new Date("2026-12-03T08:00:00.000Z"),
    idempotencyKey: "optout-1",
  };

  it("records an email opt-out with its source and time on the matching person", async () => {
    const { cfg, replay } = setup("opt_out_email");
    await expect(updateConsent(cfg, optOut)).resolves.toEqual({
      kind: "applied",
      ref: "57fadf96-4eba-4f8b-99e6-0272e13c29ef",
    });
    const patch = replay.calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({
      emailOptIn: false,
      consentAt: "2026-12-03T08:00:00.000Z",
      consentSource: "listmonk_unsubscribe",
    });
    expect(patch?.headers["idempotency-key"]).toBe("optout-1:57fadf96-4eba-4f8b-99e6-0272e13c29ef");
  });

  it("is unchanged when the person already has that consent", async () => {
    const { cfg, replay } = setup("opt_out_email_again");
    await expect(updateConsent(cfg, optOut)).resolves.toMatchObject({ kind: "unchanged" });
    expect(replay.calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("never lets an older event overwrite a newer consent change", async () => {
    const { cfg, replay } = setup("opt_out_email_again");
    const stale = { ...optOut, optIn: true, source: "old_import", at: new Date("2026-11-01T00:00:00.000Z") };
    await expect(updateConsent(cfg, stale)).resolves.toEqual({
      kind: "drifted",
      note: "person 57fadf96-4eba-4f8b-99e6-0272e13c29ef has a newer consent change",
    });
    expect(replay.calls.some((call) => call.method === "PATCH")).toBe(false);
  });

  it("matches a WhatsApp opt-out by phone number whatever its formatting", async () => {
    const { cfg, replay } = setup("opt_out_phone");
    const result = await updateConsent(cfg, {
      match: { kind: "phone", phone: "+91 98100 00003" },
      channel: "whatsapp",
      optIn: false,
      source: "whatsapp_keyword",
      at: new Date("2026-12-03T09:00:00.000Z"),
      idempotencyKey: "optin-1",
    });
    expect(result).toEqual({ kind: "applied", ref: "d415c229-e266-4e99-a08b-cd33fb4d6a3f" });
    expect(replay.calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ whatsappOptIn: false });
  });

  it("refuses when no person matches, and rejects a change without a source", async () => {
    const { cfg } = setup("consent_no_match");
    await expect(
      updateConsent(cfg, { ...optOut, match: { kind: "email", email: "nobody@example.test" } }),
    ).resolves.toEqual({ kind: "refused", note: "no Twenty person matches that email" });
    await expect(updateConsent(cfg, { ...optOut, source: " " })).rejects.toThrow();
  });
});

describe("Twenty configuration, health, filters and links", () => {
  it("builds one client's HTTP target from env and skips clients without a key", () => {
    const settings = { fetch, logger: { info: () => undefined, warn: () => undefined, error: () => undefined } };
    const env = { TWENTY_BASE_URL: "http://twenty.local/", TWENTY_API_KEY_DEMO_HOME: "k1" };
    expect(twentyHttpFromEnv(env, { clientSlug: "demo-home", settings })).toMatchObject({
      baseUrl: "http://twenty.local",
      headers: { authorization: "Bearer k1" },
    });
    expect(twentyHttpFromEnv(env, { clientSlug: "other", settings })).toBeNull();
  });

  it("reports health from an authenticated people read", async () => {
    await expect(twenty.health(setup("health").cfg)).resolves.toEqual({ kind: "ok", detail: "twenty healthy" });
    await expect(twenty.health(setup("health_down").cfg)).resolves.toMatchObject({ kind: "down" });
  });

  it("treats a segment view without filters as unsupported, never as everyone", () => {
    const view = { id: "v", name: "Segment: All", objectMetadataId: "o", type: "TABLE", viewFilters: [] };
    expect(segmentRule(view, new Map())).toEqual({ kind: "unsupported", reason: "no filters" });
  });

  it("evaluates select, number and date filters the way Twenty views do", () => {
    const record = { stage: "LEAD", score: 42, createdAt: "2026-11-20T10:00:00.000Z", tags: null };
    expect(matches(record, { field: "stage", subField: null, operand: "IS", value: '["LEAD","WON"]' })).toBe(true);
    expect(matches(record, { field: "stage", subField: null, operand: "IS_NOT", value: '["LEAD"]' })).toBe(false);
    expect(matches(record, { field: "score", subField: null, operand: "GREATER_THAN_OR_EQUAL", value: "40" })).toBe(
      true,
    );
    expect(matches(record, { field: "score", subField: null, operand: "LESS_THAN_OR_EQUAL", value: "x" })).toBe(false);
    expect(
      matches(record, { field: "createdAt", subField: null, operand: "IS_AFTER", value: "2026-11-01T00:00:00Z" }),
    ).toBe(true);
    expect(
      matches(record, { field: "createdAt", subField: null, operand: "IS_BEFORE", value: "2026-11-01T00:00:00Z" }),
    ).toBe(false);
    expect(matches(record, { field: "tags", subField: null, operand: "IS_EMPTY", value: "" })).toBe(true);
    expect(matches(record, { field: "tags", subField: null, operand: "DOES_NOT_CONTAIN", value: "vip" })).toBe(true);
  });

  it("links to the person record and the segment view on the engine's own screens", () => {
    expect(personRecordUrl("https://crm.example.test", "p 1")).toBe("https://crm.example.test/object/person/p%201");
    expect(segmentViewUrl("https://crm.example.test", "v1")).toBe("https://crm.example.test/objects/people?viewId=v1");
  });
});

import { loadScenarios, replay } from "@citeladder/adapters/kit/testing";
import { createLogger } from "@citeladder/core";
import { contactBoard, createClient } from "@citeladder/db";
import { createTestDatabase, testDatabaseUrl, type TestDatabase } from "@citeladder/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contactLabel, optedIn, segmentNames, shareOf, shortDate } from "./contacts";
import { newSegmentSchema } from "./segment-writes-schema";
import { segmentFilters, writeSegment, type SegmentDeps } from "./segment-writes";

const adminUrl = testDatabaseUrl();
const BASE = "http://twenty.test";
const KEY = "9a7c1e52-6b0d-4f3a-8e21-5c4b3a2d1f00";
const scenario = loadScenarios(new URL("../../../packages/adapters/twenty/fixtures/exchanges.json", import.meta.url));

describe("new segment requests", () => {
  it("accepts the three rules and refuses names without letters or digits", () => {
    expect(newSegmentSchema.parse({ name: " Buyers ", who: "email", key: KEY })).toEqual({
      name: "Buyers",
      who: "email",
      key: KEY,
    });
    expect(newSegmentSchema.safeParse({ name: "--", who: "email", key: KEY }).success).toBe(false);
    expect(newSegmentSchema.safeParse({ name: "Pune", who: "city", key: KEY }).success).toBe(false);
    expect(segmentFilters({ name: "Pune", who: "city", city: "Pune", key: KEY })).toEqual([
      { field: "city", subField: null, operand: "IS", value: "Pune" },
    ]);
  });
});

describe("contact display", () => {
  it("labels hashed contacts without personal data and states shares and consent", () => {
    expect(contactLabel("0000ffff".padEnd(64, "a"))).toBe("Customer 75535");
    expect(shareOf(12_900, 18_420)).toBe("70% of contacts");
    expect(shareOf(0, 0)).toBeNull();
    expect(optedIn({ emailOptIn: true, waOptIn: true })).toBe("Email, WhatsApp");
    expect(optedIn({ emailOptIn: false, waOptIn: false })).toBe("None");
    expect(shortDate(new Date("2026-11-27T20:00:00Z"), "Asia/Kolkata")).toBe("28 Nov");
  });
});

describe.skipIf(adminUrl === undefined)("segment writes through Twenty", () => {
  let database: TestDatabase;
  let clientId: string;
  const env = (): NodeJS.ProcessEnv => ({
    NODE_ENV: "test",
    TWENTY_BASE_URL: BASE,
    [`TWENTY_API_KEY_${clientId.toUpperCase()}`]: "twenty-key",
  });
  const deps = (name: string | null, vars: NodeJS.ProcessEnv): SegmentDeps => ({
    env: vars,
    fetch: replay(BASE, name === null ? [] : scenario(name)).fetch,
    logger: createLogger("segment-writes-test", () => undefined),
    db: database.db,
  });

  beforeAll(async () => {
    database = await createTestDatabase(adminUrl ?? "");
    clientId = `${database.prefix}_contacts`;
    await createClient(database.db, { client: { slug: clientId, name: "Contacts client" }, actor: "test" });
    await database.db.execute(
      sql.raw(`insert into "c_${clientId}".contacts (contact_key, email_opt_in, wa_opt_in, orders_count, spent_paise, city, segments) values
        ('${"a".repeat(64)}', true, false, 3, 1250000, 'Pune', '{buyers}'),
        ('${"b".repeat(64)}', true, true, 1, 249900, null, '{}'),
        ('${"c".repeat(64)}', false, false, 0, 0, 'Delhi', '{}')`),
    );
  });

  afterAll(async () => {
    await database.close();
  });

  it("says Twenty is not connected without a key for this client", async () => {
    const segment = { name: "Buyers", who: "email" as const, key: KEY };
    await expect(writeSegment(deps(null, { NODE_ENV: "test" }), { clientId, segment })).resolves.toEqual({
      kind: "not_connected",
    });
  });

  it("creates the segment view in Twenty and lists it on the screen", async () => {
    const segment = { name: "Buyers", who: "email" as const, key: KEY };
    const outcome = await writeSegment(deps("create_segment", env()), { clientId, segment });
    expect(outcome).toEqual({ kind: "applied", ref: "buyers" });
    const board = await contactBoard(database.db, clientId);
    expect(board.segments).toEqual([
      {
        segmentId: "buyers",
        name: "Buyers",
        size: null,
        emailReachable: null,
        waReachable: null,
        adAudienceRef: null,
        flows: [],
      },
    ]);
    expect(board.totals).toEqual({ contacts: 3, emailOptIn: 2, waOptIn: 1, repeatBuyers: 1 });
    expect(segmentNames(board.contacts[0]?.segments ?? [], board.segments)).toEqual(["Buyers"]);
  });

  it("passes on Twenty's refusal and records nothing", async () => {
    const segment = { name: "Pune buyers", who: "city" as const, city: "Pune", key: KEY };
    const outcome = await writeSegment(deps("create_segment_again", env()), { clientId, segment });
    expect(outcome).toEqual({ kind: "refused", note: "Twenty people have no field city" });
    expect((await contactBoard(database.db, clientId)).segments.map((row) => row.segmentId)).toEqual(["buyers"]);
  });
});

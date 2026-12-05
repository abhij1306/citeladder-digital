import { DEMO_CLIENT_SLUG } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { NO_CRM_SOCIAL, type CrmSocialSource } from "./crm-social.ts";
import type { MessagingSource } from "./engines.ts";
import { ingestModeDeps, NOT_INGESTED, SEEDED_ONLY, seededOnlyFor } from "./ingest-mode.ts";

async function* nothing(): AsyncGenerator<never> {
  yield* [];
}

const EMAIL: MessagingSource = { channel: "email", pull: nothing };
const CRM: CrmSocialSource = { ...NO_CRM_SOCIAL, social: nothing };
const sources = { messagingSources: () => [EMAIL], crmSocialSources: () => CRM };
const demo = { clientId: DEMO_CLIENT_SLUG, timeZone: "Asia/Kolkata" };
const acme = { clientId: "acme", timeZone: "Asia/Kolkata" };

describe("worker ingest mode", () => {
  it("in fixture mode loads nothing: the demo client keeps its seeded data and pulls no engines", async () => {
    const deps = ingestModeDeps("fixture", sources);
    await expect(deps.ingestor.ingest({ clientId: DEMO_CLIENT_SLUG, target: "shopify" })).resolves.toEqual({
      kind: "skipped",
      reason: SEEDED_ONLY,
    });
    await expect(deps.ingestor.ingest({ clientId: "acme", target: "ads" })).resolves.toEqual({
      kind: "skipped",
      reason: NOT_INGESTED,
    });
    expect(deps.engineFixtures(DEMO_CLIENT_SLUG)).toBeNull();
    expect(deps.messagingSources(demo)).toEqual([]);
    expect(deps.crmSocialSources(demo)).toBe(NO_CRM_SOCIAL);
    expect(deps.messagingSources(acme)).toEqual([EMAIL]);
    expect(deps.crmSocialSources(acme)).toBe(CRM);
  });

  it("in airbyte mode pulls engines for every client, the demo client too", () => {
    const deps = ingestModeDeps("airbyte", sources);
    expect(deps.messagingSources(demo)).toEqual([EMAIL]);
    expect(deps.crmSocialSources(demo)).toBe(CRM);
    expect(seededOnlyFor("airbyte")(DEMO_CLIENT_SLUG)).toBe(false);
    expect(seededOnlyFor("fixture")(DEMO_CLIENT_SLUG)).toBe(true);
    expect(seededOnlyFor("fixture")("acme")).toBe(false);
  });
});

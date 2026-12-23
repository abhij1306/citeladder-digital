import { CHECK_KEYS, CHECKS_FOR, DEMO_CLIENT_SLUG, DEMO_LEAD_CLIENT_SLUG, type CheckKey } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { catalogFakeScripts, DEMO_FINGERPRINTS, DEMO_LEAD_FINGERPRINTS, isDemoRun, loadCatalog } from "./demo.ts";

const catalog = await loadCatalog();
const RUN_ID = "00000000-0000-4000-8000-000000000001";

function scriptFor(clientId: string, checkKey: CheckKey) {
  const scripts = catalogFakeScripts(catalog, isDemoRun);
  return scripts({
    clientId,
    runId: RUN_ID,
    checkKey,
    instructions: "x",
    tools: [{ server: "actions", url: "http://actions.test/mcp" }],
    tokenBudget: 1,
    context: {},
  });
}

describe("demo fake scripts", () => {
  it("raise exactly the twelve Actions of the demo Actions screen, stamped with the run's client and check", () => {
    const actions = CHECKS_FOR.ecommerce.flatMap((key) => scriptFor(DEMO_CLIENT_SLUG, key)?.actions ?? []);
    expect(actions.map((action) => action["fingerprint"]).toSorted()).toEqual([...DEMO_FINGERPRINTS].toSorted());
    expect(new Set(DEMO_FINGERPRINTS).size).toBe(12);
    const firstCheck = scriptFor(DEMO_CLIENT_SLUG, "revenue_truth")?.actions[0];
    expect(firstCheck).toMatchObject({ client_id: DEMO_CLIENT_SLUG, check: "revenue_truth" });
  });

  it("raise only lead truth Actions for the lead generation demo client", () => {
    const actions = CHECKS_FOR.lead_gen.flatMap((key) => scriptFor(DEMO_LEAD_CLIENT_SLUG, key)?.actions ?? []);
    expect(actions.map((action) => action["fingerprint"])).toEqual(DEMO_LEAD_FINGERPRINTS);
  });

  it("replay only the negative scenario's reads for any other client", () => {
    for (const key of CHECK_KEYS) {
      const script = scriptFor("acme", key);
      expect(script?.actions).toEqual([]);
      expect(script?.calls.length).toBeGreaterThan(0);
    }
  });
});

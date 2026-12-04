import { CHECK_KEYS } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { catalogFakeScripts, DEMO_FINGERPRINTS, loadCatalog } from "./demo.ts";

const catalog = await loadCatalog();
const RUN_ID = "00000000-0000-4000-8000-000000000001";

function scriptFor(clientId: string, checkKey: (typeof CHECK_KEYS)[number]) {
  const scripts = catalogFakeScripts(catalog, (id) => id === "demo");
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
    const actions = CHECK_KEYS.flatMap((key) => scriptFor("demo", key)?.actions ?? []);
    expect(actions.map((action) => action["fingerprint"]).toSorted()).toEqual([...DEMO_FINGERPRINTS].toSorted());
    expect(new Set(DEMO_FINGERPRINTS).size).toBe(12);
    const firstCheck = scriptFor("demo", "revenue_truth")?.actions[0];
    expect(firstCheck).toMatchObject({ client_id: "demo", check: "revenue_truth" });
  });

  it("replay only the negative scenario's reads for any other client", () => {
    for (const key of CHECK_KEYS) {
      const script = scriptFor("acme", key);
      expect(script?.actions).toEqual([]);
      expect(script?.calls.length).toBeGreaterThan(0);
    }
  });
});

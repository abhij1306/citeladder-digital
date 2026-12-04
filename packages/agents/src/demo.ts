import type { FakeScript, FakeScriptSource } from "@citeladder/agent-runtime";
import type { CheckKey } from "@citeladder/core";
import { z } from "zod";
import { installedChecks, loadCheck, type CheckDefinition, type Scenario } from "./catalog.ts";

export const DEMO_FINGERPRINTS: readonly string[] = [
  "revenue_truth:budget_shift:meta:120000001001>google:5000001001",
  "lifecycle_gaps:segment_campaign:baby_buyers",
  "creative_fatigue:retire_creative:meta:120000004004",
  "profit_by_product:pause_ads:9000000006",
  "paid_vs_ai_answers:bid_change:google:5000001002",
  "feed_audit:fix_price:9000000003",
  "budget_anomalies:investigate:google:5000001001:cpa",
  "feed_audit:fix_listing:offer_missing",
  "paid_vs_ai_answers:content_brief:blankets",
  "creative_fatigue:creative_brief:meta_ads",
  "customer_voice_copy:copy_change:does-the-colour-fade-after-washing",
  "incrementality_plan:test_plan:meta_ads",
];

export type Catalog = ReadonlyMap<CheckKey, CheckDefinition>;

export async function loadCatalog(): Promise<Catalog> {
  const keys = await installedChecks();
  const checks = await Promise.all(keys.map((key) => loadCheck(key)));
  return new Map(checks.map((check) => [check.key, check]));
}

const fingerprinted = z.object({ fingerprint: z.string() });
const demoSet = new Set(DEMO_FINGERPRINTS);

function scenarioOf(check: CheckDefinition, kind: Scenario["kind"]): Scenario | undefined {
  return check.scenarios.find((scenario) => scenario.kind === kind);
}

function scriptFrom(scenario: Scenario, keep: (action: Record<string, unknown>) => boolean): FakeScript {
  return {
    calls: scenario.calls.map((call) => ({ server: call.server, tool: call.tool, arguments: call.arguments })),
    actions: scenario.actions.filter(keep),
  };
}

function isDemoAction(action: Record<string, unknown>): boolean {
  const parsed = fingerprinted.safeParse(action);
  return parsed.success && demoSet.has(parsed.data.fingerprint);
}

export function catalogFakeScripts(catalog: Catalog, isDemoClient: (clientId: string) => boolean): FakeScriptSource {
  return (input) => {
    const check = catalog.get(input.checkKey);
    if (check === undefined) return undefined;
    const demo = isDemoClient(input.clientId);
    const scenario = scenarioOf(check, demo ? "positive" : "negative");
    if (scenario === undefined) return undefined;
    const script = scriptFrom(scenario, demo ? isDemoAction : () => false);
    return {
      calls: script.calls,
      actions: script.actions.map((action) => ({ ...action, client_id: input.clientId, check: input.checkKey })),
    };
  };
}

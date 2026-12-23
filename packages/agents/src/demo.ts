import type { FakeScript, FakeScriptSource } from "@citeladder/agent-runtime";
import { DEMO_CLIENT_SLUG, DEMO_LEAD_CLIENT_SLUG, type CheckKey } from "@citeladder/core";
import { z } from "zod";
import { installedChecks, loadCheck, type CheckDefinition, type Scenario } from "./catalog.ts";

export const DEMO_FINGERPRINTS: readonly string[] = [
  "revenue_truth:budget_shift:meta:120000001001>google:5000001001",
  "lifecycle_gaps:segment_campaign:baby_buyers",
  "creative_fatigue:retire_creative:meta:120000004004",
  "profit_by_product:pause_ads:8000000109",
  "paid_vs_ai_answers:bid_change:google:5000001002",
  "feed_audit:fix_price:8000000106",
  "budget_anomalies:investigate:google:5000001001:cpa",
  "feed_audit:fix_listing:offer_missing",
  "paid_vs_ai_answers:content_brief:blankets",
  "creative_fatigue:creative_brief:meta_ads",
  "customer_voice_copy:copy_change:does-the-colour-fade-after-washing",
  "incrementality_plan:test_plan:meta_ads",
];

export const DEMO_LEAD_FINGERPRINTS: readonly string[] = [
  "lead_truth:investigate:meta:120000001001",
  "lead_truth:budget_shift:meta:120000001002>google:5000001001",
];

export type Catalog = ReadonlyMap<CheckKey, CheckDefinition>;

export async function loadCatalog(): Promise<Catalog> {
  const keys = await installedChecks();
  const checks = await Promise.all(keys.map((key) => loadCheck(key)));
  return new Map(checks.map((check) => [check.key, check]));
}

const fingerprinted = z.object({ fingerprint: z.string() });
const demoSet = new Set([...DEMO_FINGERPRINTS, ...DEMO_LEAD_FINGERPRINTS]);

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

export type DemoRun = { readonly clientId: string; readonly checkKey: CheckKey };

export function isDemoRun({ clientId, checkKey }: DemoRun): boolean {
  return clientId === DEMO_CLIENT_SLUG || (clientId === DEMO_LEAD_CLIENT_SLUG && checkKey === "lead_truth");
}

export function catalogFakeScripts(catalog: Catalog, isDemo: (run: DemoRun) => boolean): FakeScriptSource {
  return (input) => {
    const check = catalog.get(input.checkKey);
    if (check === undefined) return undefined;
    const demo = isDemo(input);
    const scenario = scenarioOf(check, demo ? "positive" : "negative");
    if (scenario === undefined) return undefined;
    const script = scriptFrom(scenario, demo ? isDemoAction : () => false);
    return {
      calls: script.calls,
      actions: script.actions.map((action) => ({ ...action, client_id: input.clientId, check: input.checkKey })),
    };
  };
}

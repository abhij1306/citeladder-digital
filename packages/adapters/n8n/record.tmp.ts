import { writeFileSync } from "node:fs";
import { createLogger } from "@citeladder/core";
import { collect, engineHttp, type Fetch } from "../kit/index.ts";
import { createFromTemplate, listFlows, n8n, setActive, updateParams, type N8nConfig } from "./adapter.ts";

const BASE = process.env["REC_BASE"] ?? "";
const KEY = process.env["REC_KEY"] ?? "";
const MOCKS = process.env["REC_MOCKS"] ?? "";
const OUT = process.env["REC_OUT"] ?? "";
const CREDS = JSON.parse(process.env["REC_CREDS"] ?? "{}");

type Ex = { method: string; path: string; status: number; response?: unknown };
let current: Ex[] = [];
const scenarios: Record<string, Ex[]> = {};

function trim(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(trim);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !["workflowData", "executionData", "startData", "shared", "activeVersion", "parentFolder", "pinData"].includes(key))
      .map(([key, inner]) => [key, trim(inner)]),
  );
}

const recording: Fetch = async (input, init) => {
  const response = await fetch(input, init);
  const text = await response.text();
  const path = input.slice(BASE.length);
  const entry: Ex = { method: init?.method ?? "GET", path, status: response.status };
  if (text !== "") entry.response = trim(JSON.parse(text));
  current.push(entry);
  return new Response(text === "" ? null : text, { status: response.status });
};

const http = engineHttp(
  { engine: "n8n", baseUrl: BASE, headers: { "x-n8n-api-key": KEY } },
  { fetch: recording, logger: createLogger("rec", () => undefined) },
);
const NOW = new Date("2026-12-04T15:00:00Z");
const cfg: N8nConfig = { http, clientSlug: "demo", timeZone: "Asia/Kolkata", now: () => NOW };

async function scenario(name: string, work: () => Promise<unknown>) {
  current = [];
  const result = await work();
  scenarios[name] = current;
  process.stdout.write(`${name}: ${JSON.stringify(result).slice(0, 300)}\n`);
}

async function mocks(path: string, body?: unknown) {
  const r = await fetch(`${MOCKS}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": "t" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return r.json();
}

const settings = {
  shop_domain: "demo-home-textiles.myshopify.com",
  shopify_url: "http://mocks:4010/shopify",
  shopify_api_version: "2026-10",
  chatwoot_url: "http://mocks:4010/chatwoot",
  chatwoot_account_id: 1,
  chatwoot_inbox_id: 2,
  whatsapp_template: "abandoned_checkout_reminder",
  whatsapp_language: "en",
  listmonk_url: "http://mocks:4010/listmonk",
  listmonk_template_id: 5,
  meta_url: "http://mocks:4010/meta/v27.0",
  meta_audience_id: "120000000401",
};

const create = {
  template: "abandoned_checkout" as const,
  name: "Abandoned checkout",
  settings,
  params: { remind_after_seconds: 1, offer_after_seconds: 1, exit_after_seconds: 1 },
  credentials: CREDS,
  idempotencyKey: "act-create",
};

let id = "";
await scenario("create", async () => {
  const r = await createFromTemplate(cfg, create);
  id = r.kind === "applied" ? r.ref : "";
  return r;
});
await scenario("create_again", () => createFromTemplate(cfg, create));
await scenario("activate", () => setActive(cfg, { workflowId: id, active: true, idempotencyKey: "act-on" }));
await scenario("activate_again", () => setActive(cfg, { workflowId: id, active: true, idempotencyKey: "act-on" }));
const flows = await listFlows(cfg);
const flow = flows.find((f) => f.workflowId === id);
await mocks("/_admin/scenario/default", {});
await mocks("/shopify/admin/api/2026-10/webhooks.json", {
  webhook: { topic: "checkouts/create", address: `http://n8n:5678/webhook/${flow?.webhookPath ?? ""}`, format: "json" },
});
await new Promise((r) => setTimeout(r, 2000));
await mocks("/_admin/emit/shopify", { topic: "checkouts/create", order_id: "6000000004" });
await mocks("/_admin/emit/shopify", { topic: "checkouts/create", order_id: "6000000002" });
await new Promise((r) => setTimeout(r, 10000));
await scenario("list", () => listFlows(cfg));
await scenario("pull", () => collect(n8n.pull(cfg, new Date("2026-12-03T18:30:00Z"))));
await scenario("update_params", () =>
  updateParams(cfg, { workflowId: id, expected: { offer_code: "CART5" }, params: { offer_code: "CART7" }, idempotencyKey: "act-params" }),
);
await scenario("update_params_again", () =>
  updateParams(cfg, { workflowId: id, expected: { offer_code: "CART5" }, params: { offer_code: "CART7" }, idempotencyKey: "act-params" }),
);
await scenario("update_params_drifted", () =>
  updateParams(cfg, { workflowId: id, expected: { discount_percent: 10 }, params: { discount_percent: 15 }, idempotencyKey: "act-params-2" }),
);
await scenario("deactivate", () => setActive(cfg, { workflowId: id, active: false, idempotencyKey: "act-off" }));
await scenario("missing", () => setActive(cfg, { workflowId: "missingWorkflow1", active: false, idempotencyKey: "act-x" }));
const other = { ...cfg, clientSlug: "other" };
await scenario("other_client", () => setActive(other, { workflowId: id, active: true, idempotencyKey: "act-y" }));
await scenario("health", () => n8n.health(cfg));
writeFileSync(OUT, `${JSON.stringify(scenarios, null, 2)}\n`);

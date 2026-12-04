import { createLogger } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { collect, engineHttp, type EngineHttp } from "../kit/index.ts";
import { createFromTemplate, listFlows, n8n, setActive, updateParams, type N8nConfig } from "./adapter.ts";
import { CREDENTIAL_ROLES, type CredentialRole, type FlowSettings } from "./schemas.ts";

const env = z
  .object({
    N8N_E2E_BASE_URL: z.url().optional(),
    N8N_E2E_API_KEY: z.string().min(1).optional(),
    N8N_E2E_MOCKS_URL: z.url().optional(),
    N8N_E2E_N8N_INTERNAL_URL: z.url().default("http://n8n:5678"),
    N8N_E2E_MOCKS_INTERNAL_URL: z.url().default("http://mocks:4010"),
  })
  .parse(process.env);

const WAIT_MS = 45_000;
const POLL_MS = 500;
const SHOPIFY_VERSION = "2026-10";

const CREDENTIAL_HEADERS: Readonly<Record<CredentialRole, readonly [string, string]>> = {
  shopify: ["X-Shopify-Access-Token", "shpat_e2e"],
  chatwoot: ["api_access_token", "chatwoot-e2e"],
  listmonk: ["Authorization", "token citeladder-api:e2e"],
  meta: ["Authorization", "Bearer e2e"],
};

const writeSchema = z.object({ method: z.string(), path: z.string(), body: z.unknown() });
const logSchema = z.object({ writes: z.array(writeSchema) });
const deliveredSchema = z.object({ delivered: z.array(z.object({ kind: z.string(), status: z.number().optional() })) });

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function until<T>(probe: () => Promise<T | null>, what: string): Promise<T> {
  const deadline = Date.now() + WAIT_MS;
  const attempt = async (): Promise<T> => {
    const value = await probe();
    if (value !== null) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(POLL_MS);
    return attempt();
  };
  return attempt();
}

async function mocks(path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${env.N8N_E2E_MOCKS_URL ?? ""}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-shopify-access-token": "shpat_e2e" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return response.json();
}

async function createCredentials(http: EngineHttp): Promise<Record<CredentialRole, string>> {
  const ids = await Promise.all(
    CREDENTIAL_ROLES.map(async (role) => {
      const [name, value] = CREDENTIAL_HEADERS[role];
      const response = await fetch(`${http.baseUrl}/api/v1/credentials`, {
        method: "POST",
        headers: { ...http.headers, "content-type": "application/json" },
        body: JSON.stringify({ name: `e2e ${role}`, type: "httpHeaderAuth", data: { name, value } }),
      });
      return [role, z.object({ id: z.string() }).parse(await response.json()).id] as const;
    }),
  );
  return z.record(z.enum(CREDENTIAL_ROLES), z.string()).parse(Object.fromEntries(ids));
}

function settings(): FlowSettings {
  const base = env.N8N_E2E_MOCKS_INTERNAL_URL;
  return {
    shop_domain: "demo-home-textiles.myshopify.com",
    shopify_url: `${base}/shopify`,
    shopify_api_version: SHOPIFY_VERSION,
    chatwoot_url: `${base}/chatwoot`,
    chatwoot_account_id: 1,
    chatwoot_inbox_id: 2,
    whatsapp_template: "abandoned_checkout_reminder",
    whatsapp_language: "en",
    listmonk_url: `${base}/listmonk`,
    listmonk_template_id: 5,
    meta_url: `${base}/meta/v27.0`,
    meta_audience_id: "120000000401",
  };
}

async function emitCheckout(orderId: string): Promise<void> {
  await until(async () => {
    const result = deliveredSchema.parse(
      await mocks("/_admin/emit/shopify", { topic: "checkouts/create", order_id: orderId }),
    );
    return result.delivered.every((delivery) => delivery.status === 200) ? true : null;
  }, `n8n to accept checkout ${orderId}`);
}

const live =
  env.N8N_E2E_BASE_URL !== undefined && env.N8N_E2E_API_KEY !== undefined && env.N8N_E2E_MOCKS_URL !== undefined;

describe.skipIf(!live)("abandoned checkout flow on the mocks (real n8n)", () => {
  it("reminds on WhatsApp via Chatwoot, emails the offer via Listmonk and adds to the Meta audience, only with consent", async () => {
    const http = engineHttp(
      { engine: "n8n", baseUrl: env.N8N_E2E_BASE_URL ?? "", headers: { "x-n8n-api-key": env.N8N_E2E_API_KEY ?? "" } },
      { fetch, logger: createLogger("flow-e2e", () => undefined) },
    );
    const started = new Date();
    const cfg: N8nConfig = { http, clientSlug: "demo", timeZone: "Asia/Kolkata", now: () => new Date() };
    await mocks("/_admin/scenario/default", {});
    const created = await createFromTemplate(cfg, {
      template: "abandoned_checkout",
      segmentId: `e2e_${started.getTime()}`,
      settings: settings(),
      params: { remind_after_seconds: 1, offer_after_seconds: 1, exit_after_seconds: 1 },
      credentials: await createCredentials(http),
      idempotencyKey: `e2e-${started.getTime()}`,
    });
    expect(created.kind).toBe("applied");
    const workflowId = created.kind === "applied" ? created.ref : "";
    await expect(
      setActive(cfg, { workflowId, active: true, idempotencyKey: `e2e-on-${started.getTime()}` }),
    ).resolves.toEqual({
      kind: "applied",
      ref: workflowId,
    });
    await expect(
      updateParams(cfg, {
        workflowId,
        expected: { offer_code: "CART5" },
        params: { offer_code: "CART7" },
        idempotencyKey: `e2e-params-${started.getTime()}`,
      }),
    ).resolves.toEqual({ kind: "applied", ref: workflowId });
    const flow = (await listFlows(cfg)).find((entry) => entry.workflowId === workflowId);
    expect(flow).toMatchObject({ active: true, template: "abandoned_checkout" });
    await mocks(`/shopify/admin/api/${SHOPIFY_VERSION}/webhooks.json`, {
      webhook: {
        topic: "checkouts/create",
        address: `${env.N8N_E2E_N8N_INTERNAL_URL}/webhook/${flow?.webhookPath ?? ""}`,
        format: "json",
      },
    });
    await emitCheckout("6000000004");
    await emitCheckout("6000000002");

    const writes = await until(async () => {
      const log = logSchema.parse(await mocks("/_admin/log"));
      return log.writes.some((write) => write.path.endsWith("/users")) ? log.writes : null;
    }, "the Meta audience upload");
    await sleep(3_000);
    const final = logSchema.parse(await mocks("/_admin/log")).writes;
    const conversations = final.filter((write) => write.path.endsWith("/conversations"));
    const emails = final.filter((write) => write.path === "/listmonk/api/tx");
    const audience = final.filter((write) => write.path === "/meta/v27.0/120000000401/users");
    expect(writes.length).toBeGreaterThan(0);
    expect(conversations).toHaveLength(1);
    expect(conversations[0]?.body).toMatchObject({
      inbox_id: 2,
      message: {
        template_params: {
          name: "abandoned_checkout_reminder",
          language: "en",
          processed_params: { "1": "Customer", "2": expect.stringContaining("demo-home-textiles.myshopify.com") },
        },
      },
    });
    expect(emails).toHaveLength(1);
    expect(emails[0]?.body).toMatchObject({
      subscriber_email: "customer10001@example.invalid",
      template_id: 5,
      data: { code: "CART7", discount_percent: 5, step: "offer" },
    });
    expect(audience).toEqual([expect.objectContaining({ body: { schema: "EMAIL_SHA256", count: 1 } })]);

    const steps = await until(async () => {
      const days = (await collect(n8n.pull(cfg, started))).filter(
        (day) => day.flowRef === `abandoned_checkout:e2e_${started.getTime()}`,
      );
      const exits = days.find((day) => day.stepRef === "Exit")?.entered ?? 0;
      return exits >= 2 ? days : null;
    }, "both executions to finish");
    const count = (stepRef: string) =>
      steps.filter((day) => day.stepRef === stepRef).reduce((sum, day) => sum + day.completed, 0);
    expect(count("Checkout started")).toBe(2);
    expect(count("WhatsApp reminder")).toBe(1);
    expect(count("Email offer")).toBe(1);
    expect(count("Add to retargeting audience")).toBe(1);
    expect(count("Exit")).toBe(2);
    await expect(
      setActive(cfg, { workflowId, active: false, idempotencyKey: `e2e-off-${started.getTime()}` }),
    ).resolves.toEqual({
      kind: "applied",
      ref: workflowId,
    });
  }, 120_000);
});

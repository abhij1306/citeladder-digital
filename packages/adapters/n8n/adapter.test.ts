import { describe, expect, it } from "vitest";
import { z } from "zod";
import { collect, loadScenarios, replayHttp } from "../kit/testing.ts";
import {
  createFromTemplate,
  listFlows,
  n8n,
  n8nHttpFromEnv,
  setActive,
  updateParams,
  type CreateFromTemplate,
  type N8nConfig,
} from "./adapter.ts";
import { flowWebhookUrl, workflowCanvasUrl } from "./links.ts";
import { FLOW_PARAMS, FLOW_TEMPLATES, templateFileSchema, type FlowSettings } from "./schemas.ts";
import { buildWorkflow, FLOW_SEND_STEPS, flowRefFor, loadTemplate, templateDefaults } from "./templates.ts";

const BASE = "http://n8n.test";
const connectionsSchema = z.record(
  z.string(),
  z.object({ main: z.array(z.array(z.object({ node: z.string() })).nullable()) }),
);
const SINCE = new Date("2026-12-03T18:30:00Z");
const WORKFLOW = "qIADNMj70baO3JfO";
const DEMO_TAG = "K9yziUE59ZYw4gj7";
const scenario = loadScenarios(new URL("./fixtures/exchanges.json", import.meta.url));

function setup(name: string, clientSlug = "demo") {
  const { http, replay } = replayHttp(
    { engine: "n8n", baseUrl: BASE, headers: { "x-n8n-api-key": "n8n-key" } },
    scenario(name),
  );
  const cfg: N8nConfig = { http, clientSlug, timeZone: "Asia/Kolkata", now: () => SINCE };
  return { cfg, replay };
}

const SETTINGS: FlowSettings = {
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

const CREATE: CreateFromTemplate = {
  template: "abandoned_checkout",
  segmentId: "cart_abandoners",
  settings: SETTINGS,
  params: { remind_after_seconds: 1, offer_after_seconds: 1, exit_after_seconds: 1 },
  credentials: { shopify: "cred-shopify", chatwoot: "cred-chatwoot", listmonk: "cred-listmonk", meta: "cred-meta" },
  idempotencyKey: "act-create",
};

describe("n8n adapter contract", () => {
  it("pulls executions per node into daily step counts under the flow ref, without personal data", async () => {
    const { cfg, replay } = setup("pull");
    const days = await collect(n8n.pull(cfg, SINCE));
    const step = (stepRef: string) => days.find((day) => day.stepRef === stepRef);
    expect(days.every((day) => day.flowRef === "abandoned_checkout:cart_abandoners" && day.date === "2026-12-04")).toBe(
      true,
    );
    expect(step("Checkout started")).toMatchObject({ entered: 2, completed: 2 });
    expect(step("WhatsApp opted in?")).toMatchObject({ entered: 2, completed: 2 });
    expect(step("WhatsApp reminder")).toMatchObject({ entered: 1, completed: 1 });
    expect(step("Email offer")).toMatchObject({ entered: 1, completed: 1 });
    expect(step("Add to retargeting audience")).toMatchObject({ entered: 1, completed: 1 });
    expect(step("Exit")).toMatchObject({ entered: 2, completed: 2 });
    expect(replay.unused()).toEqual([]);
    const executions = replay.calls.find((call) => call.path.startsWith("/api/v1/executions"));
    expect(executions?.path).toContain("redactExecutionData=true");
    expect(executions?.path).toContain("startedAfter=2026-11-19T18%3A29%3A57.000Z");
    expect(replay.calls[0]?.headers["x-n8n-api-key"]).toBe("n8n-key");
  });

  it("lists the client's flows with template, params and webhook path", async () => {
    const flows = await listFlows(setup("list").cfg);
    expect(flows).toEqual([
      {
        workflowId: WORKFLOW,
        flowRef: "abandoned_checkout:cart_abandoners",
        name: "abandoned_checkout:cart_abandoners",
        active: true,
        template: "abandoned_checkout",
        params: {
          remind_after_seconds: 1,
          offer_after_seconds: 1,
          exit_after_seconds: 1,
          offer_code: "CART5",
          discount_percent: 5,
        },
        webhookPath: expect.stringMatching(/^demo-abandoned-checkout-[0-9a-f]{18}$/) as unknown,
      },
    ]);
  });

  it("creates a flow from a template, tags it for the client and names it <template>:<segment_id>", async () => {
    const { cfg, replay } = setup("create");
    await expect(createFromTemplate(cfg, CREATE)).resolves.toEqual({ kind: "applied", ref: WORKFLOW });
    const post = replay.calls.find((call) => call.method === "POST");
    const body = templateFileSchema.parse(post?.body);
    expect(body.name).toBe("abandoned_checkout:cart_abandoners");
    expect(body.staticData.global).toMatchObject({
      template: "abandoned_checkout",
      flow_ref: "abandoned_checkout:cart_abandoners",
      params: { remind_after_seconds: 1, offer_code: "CART5", discount_percent: 5 },
      settings: SETTINGS,
    });
    const webhook = body.nodes.find((node) => node.type === "n8n-nodes-base.webhook");
    expect(webhook?.parameters["path"]).toMatch(/^demo-abandoned-checkout-[0-9a-f]{18}$/);
    const credentialIds = body.nodes.flatMap((node) => Object.values(node.credentials ?? {}).map((ref) => ref.id));
    expect(new Set(credentialIds)).toEqual(new Set(["cred-shopify", "cred-chatwoot", "cred-listmonk", "cred-meta"]));
    expect(post?.headers["idempotency-key"]).toBe("act-create");
    expect(replay.calls.at(-1)).toMatchObject({ method: "PUT", body: [{ id: DEMO_TAG }] });
  });

  it("leaves an existing flow for the same template and segment unchanged", async () => {
    const { cfg, replay } = setup("create_again");
    await expect(createFromTemplate(cfg, CREATE)).resolves.toEqual({ kind: "unchanged", ref: WORKFLOW });
    expect(replay.calls.every((call) => call.method === "GET")).toBe(true);
    const changed = setup("create_again");
    await expect(
      createFromTemplate(changed.cfg, { ...CREATE, params: { ...CREATE.params, offer_code: "CART9" } }),
    ).resolves.toEqual({
      kind: "drifted",
      note: `flow ${WORKFLOW} (abandoned_checkout:cart_abandoners) exists with other params or settings`,
    });
  });

  it("re-tags a flow it created whose tagging failed instead of creating a second one", async () => {
    const { cfg, replay } = setup("create_orphan");
    await expect(
      createFromTemplate(cfg, {
        ...CREATE,
        params: { ...CREATE.params, offer_code: "CART7" },
        idempotencyKey: "act-retag",
      }),
    ).resolves.toEqual({
      kind: "applied",
      ref: WORKFLOW,
    });
    expect(replay.calls.filter((call) => call.method !== "GET")).toMatchObject([
      { method: "PUT", path: `/api/v1/workflows/${WORKFLOW}/tags`, body: [{ id: DEMO_TAG }] },
    ]);
  });

  it("refuses params or settings the template does not allow and padded or overlong segment ids, before any call", async () => {
    const { cfg, replay } = setup("create_invalid");
    await expect(
      createFromTemplate(cfg, { ...CREATE, segmentId: "other_segment", params: { discount_percent: 95 } }),
    ).resolves.toEqual({
      kind: "refused",
      note: "flow abandoned_checkout:other_segment: discount_percent: Too big: expected number to be <=90",
    });
    await expect(
      createFromTemplate(cfg, { ...CREATE, settings: { ...SETTINGS, shopify_url: "ftp://shop" } }),
    ).resolves.toMatchObject({ kind: "refused" });
    for (const segmentId of ["", " cart", "x".repeat(200)]) {
      await expect(createFromTemplate(cfg, { ...CREATE, segmentId })).resolves.toMatchObject({ kind: "refused" });
    }
    expect(replay.calls).toEqual([]);
  });

  it("turns a flow on and off, and treats the current state as done", async () => {
    const on = setup("activate");
    await expect(setActive(on.cfg, { workflowId: WORKFLOW, active: true, idempotencyKey: "act-on" })).resolves.toEqual({
      kind: "applied",
      ref: WORKFLOW,
    });
    expect(on.replay.calls.at(-1)).toMatchObject({
      method: "POST",
      path: `/api/v1/workflows/${WORKFLOW}/activate`,
      headers: { "idempotency-key": "act-on" },
    });
    const again = setup("activate_again");
    await expect(
      setActive(again.cfg, { workflowId: WORKFLOW, active: true, idempotencyKey: "act-on" }),
    ).resolves.toEqual({ kind: "unchanged", ref: WORKFLOW });
    const off = setup("deactivate");
    await expect(
      setActive(off.cfg, { workflowId: WORKFLOW, active: false, idempotencyKey: "act-off" }),
    ).resolves.toEqual({ kind: "applied", ref: WORKFLOW });
  });

  it("updates params in workflow static data, keeping nodes, after re-checking the approved values", async () => {
    const { cfg, replay } = setup("update_params");
    const input = {
      workflowId: WORKFLOW,
      expected: { offer_code: "CART5" },
      params: { offer_code: "CART7" },
      idempotencyKey: "act-params",
    };
    await expect(updateParams(cfg, input)).resolves.toEqual({ kind: "applied", ref: WORKFLOW });
    const put = replay.calls.at(-1);
    const body = templateFileSchema.parse(put?.body);
    expect(body.staticData.global.params).toMatchObject({ offer_code: "CART7", discount_percent: 5 });
    expect(body.staticData.global).toMatchObject({ lookback_seconds: 3 });
    expect(body.nodes).toHaveLength(loadTemplate("abandoned_checkout").nodes.length);
    expect(put?.headers["idempotency-key"]).toBe("act-params");
    await expect(updateParams(setup("update_params_again").cfg, input)).resolves.toEqual({
      kind: "unchanged",
      ref: WORKFLOW,
    });
  });

  it("aborts a param change that drifted and refuses one the template does not allow", async () => {
    await expect(
      updateParams(setup("update_params_drifted").cfg, {
        workflowId: WORKFLOW,
        expected: { discount_percent: 10 },
        params: { discount_percent: 15 },
        idempotencyKey: "act-params-2",
      }),
    ).resolves.toEqual({ kind: "drifted", note: `flow ${WORKFLOW}: discount_percent is 5, expected 10` });
    await expect(
      updateParams(setup("update_params_again").cfg, {
        workflowId: WORKFLOW,
        expected: { discount_percent: 5 },
        params: { discount_percent: 95 },
        idempotencyKey: "act-params-3",
      }),
    ).resolves.toMatchObject({ kind: "refused" });
  });

  it("refuses another client's flow and reports a deleted one as drift", async () => {
    await expect(
      setActive(setup("other_client", "other").cfg, { workflowId: WORKFLOW, active: true, idempotencyKey: "a" }),
    ).resolves.toEqual({ kind: "refused", note: `flow ${WORKFLOW} is not tagged client:other` });
    await expect(
      setActive(setup("missing").cfg, { workflowId: "missingWorkflow1", active: false, idempotencyKey: "b" }),
    ).resolves.toEqual({ kind: "drifted", note: "flow missingWorkflow1 no longer exists in n8n" });
  });

  it("retries a throttled health check and reports a down engine without throwing", async () => {
    await expect(n8n.health(setup("health_throttled").cfg)).resolves.toEqual({
      kind: "ok",
      detail: "n8n API reachable",
    });
    await expect(n8n.health(setup("health_down").cfg)).resolves.toMatchObject({ kind: "down" });
  });

  it("reads its base URL and API key from the environment and links to the canvas and webhook", () => {
    const settings = { fetch: () => Promise.reject(new Error("unused")), logger: setup("list").cfg.http.logger };
    expect(n8nHttpFromEnv({ N8N_BASE_URL: BASE, N8N_API_KEY: " " }, settings)).toBeNull();
    expect(n8nHttpFromEnv({ N8N_BASE_URL: `${BASE}/`, N8N_API_KEY: "k" }, settings)).toMatchObject({
      baseUrl: BASE,
      headers: { "x-n8n-api-key": "k" },
    });
    expect(workflowCanvasUrl("https://flows.agency.example", WORKFLOW)).toBe(
      `https://flows.agency.example/workflow/${WORKFLOW}`,
    );
    expect(flowWebhookUrl("https://hooks.agency.example/", "demo-abandoned-checkout-ab")).toBe(
      "https://hooks.agency.example/webhook/demo-abandoned-checkout-ab",
    );
  });
});

describe("flow templates", () => {
  it.each(FLOW_TEMPLATES)("%s names attribution send steps that exist in the template", (template) => {
    const names = new Set(loadTemplate(template).nodes.map((node) => node.name));
    const sends = FLOW_SEND_STEPS[template];
    expect(sends.every((send) => names.has(send.node))).toBe(true);
    expect(sends.some((send) => send.sendsOfferCode)).toBe(true);
  });

  it.each(FLOW_TEMPLATES)("%s ships valid default params, one webhook and only role-bound credentials", (template) => {
    const file = loadTemplate(template);
    expect(FLOW_PARAMS[template].safeParse(file.staticData.global.params).success).toBe(true);
    expect(templateDefaults(template)).toEqual(file.staticData.global.params);
    expect(file.nodes.filter((node) => node.type === "n8n-nodes-base.webhook")).toHaveLength(1);
    const names = new Set(file.nodes.map((node) => node.name));
    expect(names.size).toBe(file.nodes.length);
    const targets = Object.values(file.connections).flatMap(
      (value) => JSON.stringify(value).match(/"node":"[^"]+"/g) ?? [],
    );
    expect(targets.every((target) => names.has(target.slice(8, -1)))).toBe(true);
    const built = buildWorkflow(
      {
        clientSlug: "demo",
        template,
        credentials: { shopify: "s", chatwoot: "c", listmonk: "l", meta: "m" },
        path: "demo-path",
      },
      { name: flowRefFor(template, "seg"), settings: SETTINGS, params: {} },
    );
    if (built.kind !== "built") throw new Error(built.note);
    const { workflow } = built;
    expect(workflow.staticData.global.client).toBe("demo");
    expect(workflow.staticData.global.flow_ref).toBe(`${template}:seg`);
    expect(
      workflow.nodes.every(
        (node) =>
          node.credentials === undefined ||
          Object.values(node.credentials).every((ref) => ["s", "c", "l", "m"].includes(ref.id ?? "")),
      ),
    ).toBe(true);
  });

  it.each(FLOW_TEMPLATES)("%s reaches no send without passing a consent gate", (template) => {
    const file = loadTemplate(template);
    const consentGates = new Set(
      file.nodes
        .filter(
          (node) => node.type === "n8n-nodes-base.if" && /email_ok|whatsapp_ok/.test(JSON.stringify(node.parameters)),
        )
        .map((node) => node.name),
    );
    const edges = connectionsSchema.parse(file.connections);
    const trigger = file.nodes.find((node) => node.type === "n8n-nodes-base.webhook")?.name ?? "";
    const seen = new Set<string>([trigger]);
    const queue = [trigger];
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      const outputs = edges[name]?.main ?? [];
      outputs.forEach((targets, index) => {
        if (consentGates.has(name) && index === 0) return;
        for (const target of targets ?? []) {
          if (!seen.has(target.node)) {
            seen.add(target.node);
            queue.push(target.node);
          }
        }
      });
    }
    const sends = file.nodes.filter(
      (node) => node.type === "n8n-nodes-base.httpRequest" && node.parameters["method"] === "POST",
    );
    expect(sends.length).toBeGreaterThan(0);
    expect(sends.filter((node) => seen.has(node.name)).map((node) => node.name)).toEqual([]);
  });
});

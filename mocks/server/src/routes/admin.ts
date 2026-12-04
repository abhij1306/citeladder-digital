import { Hono } from "hono";
import { z } from "zod";
import type { MockStore } from "../store.ts";
import { signWebhook, WEBHOOK_TOPICS, webhookPayload } from "./shopify.ts";
import { statusWebhook } from "./whatsapp.ts";

export type Deliver = (request: Request) => Promise<Response>;

export type AdminOptions = { readonly deliver: Deliver; readonly shopifyWebhookSecret: string };

type Delivery =
  | { readonly address: string; readonly kind: "delivered"; readonly status: number }
  | { readonly address: string; readonly kind: "unreachable" };

const shopifyEmit = z.object({ topic: z.enum(WEBHOOK_TOPICS), order_id: z.string().regex(/^\d+$/) });

const whatsappEmit = z.object({
  message_id: z.string().min(1),
  status: z.enum(["sent", "delivered", "read", "failed"]),
  callback_url: z.url(),
});

async function post(deliver: Deliver, request: Request): Promise<Delivery> {
  try {
    const response = await deliver(request);
    return { address: request.url, kind: "delivered", status: response.status };
  } catch {
    return { address: request.url, kind: "unreachable" };
  }
}

export function adminRoutes(store: MockStore, options: AdminOptions) {
  const app = new Hono();

  app.post("/reset", (c) => {
    store.reset();
    return c.json({ status: "reset" });
  });

  app.get("/log", (c) => {
    const prefix = c.req.query("prefix") ?? "";
    return c.json({ writes: store.writes().filter((write) => write.path.startsWith(prefix)) });
  });

  app.get("/scenario", (c) => c.json({ scenario: store.scenario() }));

  app.post("/scenario/:name", (c) => {
    const name = c.req.param("name");
    if (!store.loadScenario(name)) return c.json({ error: "unknown_scenario", scenario: name }, 404);
    return c.json({ status: "loaded", scenario: name });
  });

  app.post("/emit/shopify", async (c) => {
    const parsed = shopifyEmit.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { data, webhooks } = store.state();
    const order = data.shopify.orders.find((entry) => entry.id === parsed.data.order_id);
    if (order === undefined) return c.json({ error: "unknown_order" }, 404);
    const body = JSON.stringify(webhookPayload(parsed.data.topic, order, data));
    const targets = webhooks.filter((hook) => hook.topic === parsed.data.topic);
    const delivered = await Promise.all(
      targets.map((hook) =>
        post(
          options.deliver,
          new Request(hook.address, {
            method: "POST",
            body,
            headers: {
              "content-type": "application/json",
              "x-shopify-topic": hook.topic,
              "x-shopify-shop-domain": data.accounts.shopifyShop,
              "x-shopify-hmac-sha256": signWebhook(body, options.shopifyWebhookSecret),
              "x-shopify-webhook-id": `${hook.id}-${order.id}`,
              "x-shopify-api-version": hook.apiVersion,
            },
          }),
        ),
      ),
    );
    return c.json({ delivered });
  });

  app.post("/emit/whatsapp", async (c) => {
    const parsed = whatsappEmit.safeParse(await c.req.json<unknown>().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const { data, messages } = store.state();
    const message = messages.find((entry) => entry.id === parsed.data.message_id);
    if (message === undefined) return c.json({ error: "unknown_message" }, 404);
    const body = JSON.stringify(statusWebhook(data, { message, status: parsed.data.status, at: store.now() }));
    const delivery = await post(
      options.deliver,
      new Request(parsed.data.callback_url, { method: "POST", body, headers: { "content-type": "application/json" } }),
    );
    return c.json({ delivered: [delivery] });
  });

  return app;
}

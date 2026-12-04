import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import { createStore } from "./store.ts";

const fixedClock = () => new Date("2026-11-30T10:00:00.000Z");

describe("mock server", () => {
  it("reports healthy", async () => {
    const response = await createApp().request("/health");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok" });
  });

  it("lists recorded writes in order with their time", async () => {
    const store = createStore(fixedClock);
    store.record({ method: "POST", path: "/meta/v23.0/act_1/campaigns", body: { status: "PAUSED" } });
    store.record({ method: "POST", path: "/whatsapp/messages", body: { to: "contact_key_1" } });

    const response = await createApp(store).request("/_admin/log");

    expect(await response.json()).toEqual({
      writes: [
        {
          method: "POST",
          path: "/meta/v23.0/act_1/campaigns",
          body: { status: "PAUSED" },
          at: "2026-11-30T10:00:00.000Z",
        },
        { method: "POST", path: "/whatsapp/messages", body: { to: "contact_key_1" }, at: "2026-11-30T10:00:00.000Z" },
      ],
    });
  });

  it("clears recorded writes on reset", async () => {
    const store = createStore(fixedClock);
    store.record({ method: "POST", path: "/whatsapp/messages", body: {} });
    const app = createApp(store);

    const reset = await app.request("/_admin/reset", { method: "POST" });
    const log = await app.request("/_admin/log");

    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ status: "reset" });
    expect(await log.json()).toEqual({ writes: [] });
  });

  it("answers unknown paths with a JSON 404", async () => {
    const response = await createApp().request("/shopify/admin/api/2026-10/orders.json");
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: "not_found", path: "/shopify/admin/api/2026-10/orders.json" });
  });

  it("rejects reset over GET", async () => {
    const response = await createApp().request("/_admin/reset");
    expect(response.status).toBe(404);
  });
});

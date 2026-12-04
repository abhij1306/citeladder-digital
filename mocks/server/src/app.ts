import { Hono } from "hono";
import { createStore, type MockStore } from "./store.ts";

export function createApp(store: MockStore = createStore()) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ status: "ok" }));

  app.post("/_admin/reset", (c) => {
    store.reset();
    return c.json({ status: "reset" });
  });

  app.get("/_admin/log", (c) => c.json({ writes: store.writes() }));

  app.notFound((c) => c.json({ error: "not_found", path: c.req.path }, 404));

  return app;
}

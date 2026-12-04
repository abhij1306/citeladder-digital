import { createApp, type AppOptions } from "./app.ts";
import { createStore, type StoreOptions } from "./store.ts";

export const NOW = new Date("2026-12-01T00:30:00.000Z");

export const AUTH = {
  shopify: { "x-shopify-access-token": "shpat_test" },
  google: { authorization: "Bearer test", "developer-token": "dev-test" },
  bearer: { authorization: "Bearer test" },
} as const;

export function mockApp(options: { readonly store?: StoreOptions; readonly app?: AppOptions } = {}) {
  const store = createStore({ clock: () => NOW, ...options.store });
  const app = createApp(store, options.app);
  const call = async (path: string, init: RequestInit = {}) => {
    const response = await app.request(path, init);
    return { status: response.status, headers: response.headers, body: (await response.json()) as unknown };
  };
  const send = (path: string, request: { readonly headers: Record<string, string>; readonly json: unknown }) =>
    call(path, {
      method: "POST",
      headers: { ...request.headers, "content-type": "application/json" },
      body: JSON.stringify(request.json),
    });
  return { store, app, call, send };
}

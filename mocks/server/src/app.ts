import { Hono } from "hono";
import { guard, type Platform } from "./platform.ts";
import { adminRoutes, type AdminOptions } from "./routes/admin.ts";
import { amazonAdsPlatform, amazonAdsRoutes } from "./routes/amazon-ads.ts";
import { amazonSpPlatform, amazonSpRoutes } from "./routes/amazon-sp.ts";
import { citeladderPlatform, citeladderRoutes } from "./routes/citeladder.ts";
import { chatwootPlatform, chatwootRoutes, listmonkPlatform, listmonkRoutes } from "./routes/engines.ts";
import { flipkartPlatform, flipkartRoutes } from "./routes/flipkart.ts";
import { ga4Platform, ga4Routes } from "./routes/ga4.ts";
import { MOCK_MCP_PREFIX, mockMcpRoutes } from "./mcp/routes.ts";
import { googleAdsPlatform, googleAdsRoutes } from "./routes/google-ads.ts";
import { GOOGLE_OAUTH_PREFIX, googleOauthRoutes } from "./routes/google-oauth.ts";
import { MEDIA_PREFIX, mediaRoutes } from "./routes/media.ts";
import { metaPlatform, metaRoutes } from "./routes/meta.ts";
import { shopifyGraphqlRoutes } from "./routes/shopify-graphql.ts";
import { shopifyPlatform, shopifyRoutes } from "./routes/shopify.ts";
import { createStore, type MockStore } from "./store.ts";

export { createStore };
export type { MockStore };
export type AppOptions = Partial<AdminOptions> & { readonly googlePageRows?: number };

const DELIVERY_TIMEOUT_MS = 5_000;
const DEFAULT_WEBHOOK_SECRET = "mock-shopify-webhook-secret";

export function createApp(store: MockStore = createStore(), options: AppOptions = {}) {
  const app = new Hono();

  app.get("/health", (c) => c.json({ status: "ok" }));

  app.route(
    "/_admin",
    adminRoutes(store, {
      deliver: options.deliver ?? ((request) => fetch(request, { signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS) })),
      shopifyWebhookSecret: options.shopifyWebhookSecret ?? DEFAULT_WEBHOOK_SECRET,
    }),
  );

  const platforms: readonly [Platform, Hono][] = [
    [shopifyPlatform, shopifyRoutes(store).route("/", shopifyGraphqlRoutes(store))],
    [googleAdsPlatform, googleAdsRoutes(store, options.googlePageRows)],
    [metaPlatform, metaRoutes(store)],
    [ga4Platform, ga4Routes(store)],
    [citeladderPlatform, citeladderRoutes(store)],
    [chatwootPlatform, chatwootRoutes(store)],
    [listmonkPlatform, listmonkRoutes(store)],
    [flipkartPlatform, flipkartRoutes()],
    [amazonSpPlatform, amazonSpRoutes(store)],
    [amazonAdsPlatform, amazonAdsRoutes(store)],
  ];
  for (const [platform, routes] of platforms) {
    app.use(`${platform.prefix}/*`, guard(platform, store));
    app.route(platform.prefix, routes);
  }

  app.route(MOCK_MCP_PREFIX, mockMcpRoutes(store));
  app.route(MEDIA_PREFIX, mediaRoutes());
  app.route(GOOGLE_OAUTH_PREFIX, googleOauthRoutes());

  app.notFound((c) => c.json({ error: "not_found", path: c.req.path }, 404));

  return app;
}

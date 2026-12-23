import { createLogger } from "@citeladder/core";
import { createApp, createStore } from "@citeladder/mocks-server";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { sourceBasesFromEnv } from "./access.ts";
import { dayPull, newestWindow, planDays } from "./days.ts";
import { hideSecrets, SourceTooLargeError, type SourceHttp } from "./http.ts";
import { metaClient, metaStreams } from "./meta.ts";
import { planChanges, shopifyClient, shopifyStreams } from "./shopify.ts";

const NOW = new Date("2026-12-04T06:30:00Z");

describe("ad day windows", () => {
  it("reads newest days first, then only recent days, then the gap after a long outage", () => {
    const first = planDays(null, { today: "2026-12-04", step: 14 });
    expect(first.todo).toEqual([{ since: "2025-10-30", until: "2026-12-04" }]);
    expect(newestWindow({ since: "2025-10-30", until: "2026-12-04" }, 14)).toEqual({
      since: "2026-11-21",
      until: "2026-12-04",
    });
    const covered = { ...first, from: "2025-10-30", to: "2026-12-04", todo: [] };
    expect(planDays(covered, { today: "2026-12-05", step: 14 }).todo).toEqual([
      { since: "2026-11-06", until: "2026-12-05" },
    ]);
    expect(planDays(covered, { today: "2027-03-01", step: 14 }).todo[0]?.since).toBe("2026-11-06");
  });

  it("halves the window when the platform says it is too much data", async () => {
    const asked: string[] = [];
    const pull = dayPull({
      name: "days",
      today: "2026-12-04",
      step: 14,
      read: (window) => {
        asked.push(`${window.since}..${window.until}`);
        return asked.length === 1
          ? Promise.reject(new SourceTooLargeError("too much"))
          : Promise.resolve({ pulled: [], next: null });
      },
    });
    const refused = await pull.page(pull.begin(null));
    await pull.page(refused.state);
    expect(asked).toEqual(["2026-11-21..2026-12-04", "2026-11-28..2026-12-04"]);
  });
});

describe("Shopify changes", () => {
  it("continues from the newest change and looks back further once a day", () => {
    const input = { now: NOW, since: null, rewind: { kind: "days", days: 3 } as const, size: 25 };
    const first = planChanges(null, input);
    expect(first).toMatchObject({ from: null, high: null });
    const synced = { ...first, high: "2026-12-04T06:00:00.000Z" };
    expect(planChanges(synced, input).from).toBe("2026-12-04T05:55:00.000Z");
    const nextDay = { ...input, now: new Date("2026-12-05T07:00:00Z") };
    expect(planChanges(synced, nextDay).from).toBe("2026-12-01T06:00:00.000Z");
  });

  it("reads every refund of an order and asks for fewer lines when a nested query costs too much", async () => {
    const store = createStore({ clock: () => NOW });
    const [order] = store.state().data.shopify.orders;
    const [line] = order?.lines ?? [];
    if (order === undefined || line === undefined) throw new Error("the seed has no order");
    const lines = Array.from({ length: 23 }, (_, index) => ({ ...line, id: String(9_000 + index) }));
    const refunds = lines.map((entry) => ({ id: `8${entry.id}`, lines: [{ lineItemId: entry.id, quantity: 1 }] }));
    const changed = { ...order, lines, refunds: refunds.map((refund) => ({ ...order.refunds[0], ...refund })) };
    store.update((state) => ({
      ...state,
      data: { ...state.data, shopify: { ...state.data.shopify, orders: [changed as typeof order] } },
    }));
    const app = createApp(store);
    const sizes: number[] = [];
    const http: SourceHttp = {
      fetch: async (url, init) => {
        const { query, variables } = z
          .object({ query: z.string(), variables: z.looseObject({ first: z.number().optional() }) })
          .parse(JSON.parse(String(init?.body)));
        if (query.startsWith("query More")) sizes.push(variables.first ?? 0);
        if (!query.startsWith("query More") || (variables.first ?? 0) <= 125) return app.request(url, init);
        return Response.json({ errors: [{ message: "Too costly", extensions: { code: "MAX_COST_EXCEEDED" } }] });
      },
      retry: { attempts: 1, baseDelayMs: 1, sleep: () => Promise.resolve() },
      logger: createLogger("test", () => undefined),
      timeoutMs: 5_000,
    };
    const client = shopifyClient(
      { source: "shopify", shop: "demo.myshopify.com", login: { kind: "token", token: "shpat_test" } },
      { http, bases: sourceBasesFromEnv({ SHOPIFY_API_BASE: "http://mocks.test/shopify" }) },
    );
    const orders = shopifyStreams(client, () => NOW).find((stream) => stream.name === "orders");
    const page = await orders?.page(orders.begin(null));
    const data = z
      .object({ line_items: z.array(z.unknown()), refunds: z.array(z.unknown()) })
      .parse(page?.pulled[0]?.records[0]?.data);
    expect(data.refunds).toHaveLength(23);
    expect(data.line_items).toHaveLength(23);
    expect(sizes).toEqual([250, 125]);
  });

  it("reads every line of a long order and waits out a throttled query", async () => {
    const store = createStore({ clock: () => NOW });
    const [order] = store.state().data.shopify.orders;
    const [line] = order?.lines ?? [];
    if (order === undefined || line === undefined) throw new Error("the seed has no order");
    const lines = Array.from({ length: 23 }, (_, index) => ({ ...line, id: String(9_000 + index) }));
    store.update((state) => ({
      ...state,
      data: { ...state.data, shopify: { ...state.data.shopify, orders: [{ ...order, lines }] } },
    }));
    const app = createApp(store);
    const slept: number[] = [];
    let calls = 0;
    const http: SourceHttp = {
      fetch: async (url, init) => {
        calls += 1;
        if (calls > 1) return app.request(url, init);
        return Response.json({
          errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }],
          extensions: {
            cost: { requestedQueryCost: 500, throttleStatus: { currentlyAvailable: 100, restoreRate: 100 } },
          },
        });
      },
      retry: {
        attempts: 1,
        baseDelayMs: 1,
        sleep: (ms) => {
          slept.push(ms);
          return Promise.resolve();
        },
      },
      logger: createLogger("test", () => undefined),
      timeoutMs: 5_000,
    };
    const client = shopifyClient(
      { source: "shopify", shop: "demo.myshopify.com", login: { kind: "token", token: "shpat_test" } },
      { http, bases: sourceBasesFromEnv({ SHOPIFY_API_BASE: "http://mocks.test/shopify" }) },
    );
    const orders = shopifyStreams(client, () => NOW).find((stream) => stream.name === "orders");
    const page = await orders?.page(orders.begin(null));
    expect(page?.pulled[0]?.records[0]?.data).toMatchObject({
      line_items: lines.map((entry) => expect.objectContaining({ id: entry.id })),
    });
    expect(slept[0]).toBe(4_000);
  });
});

describe("Meta campaigns that are not in the list", () => {
  const insight = {
    campaign_id: "77",
    campaign_name: "Diwali",
    adset_id: "8",
    ad_id: "9",
    date_start: "2026-12-03",
    date_stop: "2026-12-03",
    spend: "10.50",
  };
  const streamsWith = (campaign: () => Response) => {
    const asked: string[] = [];
    const http: SourceHttp = {
      fetch: (url) => {
        const { pathname } = new URL(url);
        asked.push(pathname);
        if (pathname.endsWith("/insights")) return Promise.resolve(Response.json({ data: [insight] }));
        if (!pathname.endsWith("/campaigns")) return Promise.resolve(campaign());
        return Promise.resolve(Response.json({ data: [{ id: "77", name: "Diwali", effective_status: "ACTIVE" }] }));
      },
      retry: { attempts: 1, baseDelayMs: 1, sleep: () => Promise.resolve() },
      logger: createLogger("test", () => undefined),
      timeoutMs: 5_000,
    };
    const client = metaClient(
      { source: "facebook_marketing", accountId: "1", token: "EAAB-token" },
      { http, bases: sourceBasesFromEnv({ META_GRAPH_BASE_URL: "http://meta.test/v27.0" }) },
    );
    const streams = metaStreams(client, { accountId: "1", today: "2026-12-04" });
    const named = (name: string) => {
      const stream = streams.find((entry) => entry.name === name);
      if (stream === undefined) throw new Error(`no ${name} stream`);
      return stream;
    };
    return { asked, campaigns: named("campaigns"), insights: named("ads_insights") };
  };
  const refusal = (error: { readonly code: number; readonly error_subcode?: number }, status: number) => () =>
    Response.json({ error: { message: "refused", ...error } }, { status });

  it("marks a campaign as deleted only when Meta says that it does not exist", async () => {
    const { insights } = streamsWith(refusal({ code: 100, error_subcode: 33 }, 400));
    const page = await insights.page(insights.begin(null));
    expect(page.pulled[0]?.records[0]?.data).toMatchObject({ name: "Diwali", effective_status: "DELETED" });
  });

  it("stops the load on a temporary error instead of ending the campaign", async () => {
    const { insights } = streamsWith(refusal({ code: 2 }, 500));
    await expect(insights.page(insights.begin(null))).rejects.toThrow();
  });

  it("does not read listed campaigns again when a later part continues the load", async () => {
    const first = streamsWith(refusal({ code: 2 }, 500));
    const listed = await first.campaigns.page(first.campaigns.begin(null));
    const later = streamsWith(refusal({ code: 2 }, 500));
    later.campaigns.resume(listed.state);
    await later.insights.page(later.insights.begin(null));
    expect(later.asked).toEqual(["/v27.0/act_1/insights"]);
  });
});

describe("platform messages", () => {
  it("hides the token Shopify issued when an error repeats it", async () => {
    const http: SourceHttp = {
      fetch: (url) =>
        Promise.resolve(
          url.endsWith("/access_token")
            ? Response.json({ access_token: "shpat_issued_token", expires_in: 86_399 })
            : Response.json({ errors: [{ message: "Invalid token shpat_issued_token" }] }),
        ),
      retry: { attempts: 1, baseDelayMs: 1, sleep: () => Promise.resolve() },
      logger: createLogger("test", () => undefined),
      timeoutMs: 5_000,
    };
    const client = shopifyClient(
      {
        source: "shopify",
        shop: "demo.myshopify.com",
        login: { kind: "app", clientId: "id", clientSecret: "shpss_secret" },
      },
      { http, bases: sourceBasesFromEnv({}) },
    );
    const asked = client.ask({ query: "query Shop { shop { name } }", variables: {}, schema: z.unknown() });
    await expect(asked).rejects.toThrow("Shopify refused the query: Invalid token [hidden]");
  });

  it("hides credentials the platform repeats back", () => {
    expect(hideSecrets("bad token EAAB123456 given", ["EAAB123456"])).toBe("bad token [hidden] given");
  });
});

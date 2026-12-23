import { LIMITS } from "@citeladder/core";
import { z } from "zod";
import { SHOPIFY_API_VERSION, type AccessOf, type SourceBases } from "./access.ts";
import {
  callSource,
  hideSecrets,
  SourceAccessError,
  SourceBusyError,
  SourceTooLargeError,
  type SourceHttp,
} from "./http.ts";
import { definePull, smaller, type PulledPage, type StreamPull } from "./stream.ts";

const PLATFORM = "Shopify";
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const OVERLAP_MS = 5 * MINUTE_MS;
const THROTTLE_TRIES = 6;
const THROTTLE_WAIT_MS = 2_000;
const TOKEN_MARGIN_MS = 5 * MINUTE_MS;
const INNER_PAGE = 250;
const REFUNDS_SHOWN = 10;

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().positive().default(86_399),
});
const tokenErrorSchema = z.object({ error: z.string(), error_description: z.string().optional() });

const costSchema = z.object({
  requestedQueryCost: z.number().default(0),
  throttleStatus: z.object({ currentlyAvailable: z.number(), restoreRate: z.number().positive() }).optional(),
});
const errorSchema = z.object({
  message: z.string(),
  extensions: z.object({ code: z.string().optional() }).optional(),
});
const answerSchema = z.object({
  data: z.unknown().optional(),
  errors: z.union([z.array(errorSchema), z.string()]).optional(),
  extensions: z.object({ cost: costSchema.optional() }).optional(),
});
type Cost = z.infer<typeof costSchema>;

export type ShopifyQuery<T> = {
  readonly query: string;
  readonly variables: Readonly<Record<string, unknown>>;
  readonly schema: z.ZodType<T>;
};
export type ShopifyAnswer<T> = { readonly data: T; readonly hidden: boolean };
export type ShopifyClient = { readonly ask: <T>(query: ShopifyQuery<T>) => Promise<ShopifyAnswer<T>> };

const HIDDEN_FIELD = /not approved to (use|access)/i;

const TOKEN_REASONS = new Map([
  ["application_cannot_be_found", "Shopify does not know this client ID"],
  ["app_not_installed", "The app is not installed on this store"],
  ["shop_not_permitted", "The app and the store are not in the same Shopify organization"],
  ["invalid_client", "Shopify did not accept the client secret"],
]);

function throttleWait(cost: Cost | undefined): number {
  const status = cost?.throttleStatus;
  if (status === undefined) return 0;
  const short = (cost?.requestedQueryCost ?? 0) - status.currentlyAvailable;
  return short <= 0 ? 0 : Math.ceil((short / status.restoreRate) * 1_000);
}

export function shopifyClient(
  access: AccessOf<"shopify">,
  deps: { readonly http: SourceHttp; readonly bases: SourceBases },
): ShopifyClient {
  const { http } = deps;
  const base = deps.bases.shopify(access.shop);
  const secrets = [access.login.kind === "app" ? access.login.clientSecret : access.login.token];
  let cached: { readonly token: string; readonly until: number } | null = null;

  const accessToken = async (): Promise<string> => {
    if (access.login.kind === "token") return access.login.token;
    if (cached !== null && cached.until > Date.now()) return cached.token;
    const { status, json } = await callSource(http, {
      platform: PLATFORM,
      url: `${base}/admin/oauth/access_token`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: access.login.clientId,
        client_secret: access.login.clientSecret,
      }).toString(),
      secrets,
    });
    const token = tokenSchema.safeParse(json);
    if (token.success) {
      cached = { token: token.data.access_token, until: Date.now() + token.data.expires_in * 1_000 - TOKEN_MARGIN_MS };
      return cached.token;
    }
    if (status >= 500) throw new Error(`${PLATFORM} answered ${status} at sign-in`);
    const refused = tokenErrorSchema.safeParse(json).data;
    const reason =
      TOKEN_REASONS.get(refused?.error ?? "") ?? refused?.error_description ?? `sign-in answered ${status}`;
    throw new SourceAccessError(hideSecrets(reason, secrets));
  };

  const post = async (body: string) => {
    const token = await accessToken();
    const answer = await callSource(http, {
      platform: PLATFORM,
      url: `${base}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      headers: { "content-type": "application/json", "x-shopify-access-token": token },
      body,
      secrets: [...secrets, token],
    });
    if (answer.status === 401 || answer.status === 403) {
      cached = null;
      throw new SourceAccessError("Shopify refused the access token. Check that the app is installed on this store");
    }
    if (answer.status === 402 || answer.status === 423) {
      throw new SourceAccessError(`Shopify says this store is frozen or locked (${answer.status})`);
    }
    if (answer.status === 404) throw new SourceAccessError(`Shopify has no store at ${access.shop}`);
    if (answer.status !== 200) throw new Error(`${PLATFORM} answered ${answer.status}`);
    return answerSchema.parse(answer.json);
  };

  const ask = async <T>(query: ShopifyQuery<T>, tries = 1): Promise<ShopifyAnswer<T>> => {
    const answer = await post(JSON.stringify({ query: query.query, variables: query.variables }));
    const cost = answer.extensions?.cost;
    const errors = typeof answer.errors === "string" ? [{ message: answer.errors }] : (answer.errors ?? []);
    const codes = new Set(errors.map((error) => ("extensions" in error ? error.extensions?.code : undefined)));
    if (codes.has("THROTTLED")) {
      if (tries >= THROTTLE_TRIES) throw new SourceBusyError("Shopify is limiting requests", MINUTE_MS);
      await http.retry.sleep(Math.max(THROTTLE_WAIT_MS, throttleWait(cost)));
      return ask(query, tries + 1);
    }
    if (codes.has("MAX_COST_EXCEEDED")) throw new SourceTooLargeError("Shopify query costs too much");
    const blocking = errors.filter((error) => !HIDDEN_FIELD.test(error.message));
    if (blocking.length > 0) {
      const reason = hideSecrets(blocking.map((error) => error.message).join("; "), [
        ...secrets,
        ...(cached === null ? [] : [cached.token]),
      ]);
      if (codes.has("ACCESS_DENIED")) throw new SourceAccessError(`Shopify refused access: ${reason}`);
      throw new Error(`Shopify refused the query: ${reason}`);
    }
    await http.retry.sleep(throttleWait(cost));
    return { data: query.schema.parse(answer.data), hidden: errors.length > 0 };
  };

  return { ask: (query) => ask(query) };
}

const gid = z
  .string()
  .regex(/\/\d+(\?.*)?$/)
  .transform((id) => /\/(\d+)(?:\?.*)?$/.exec(id)?.[1] ?? id);
const plainId = z.union([z.string(), z.number()]).transform(String);
const instant = z.iso.datetime({ offset: true });
const money = z.object({ shopMoney: z.object({ amount: z.string() }) }).transform((set) => set.shopMoney.amount);
const pageInfo = z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable().default(null) });
const connection = <T extends z.ZodType>(node: T) => z.object({ nodes: z.array(node), pageInfo });
type Inner<T> = { readonly nodes: readonly T[]; readonly pageInfo: z.infer<typeof pageInfo> };

const LINE_FIELDS =
  "id quantity product { legacyResourceId } variant { legacyResourceId } originalUnitPriceSet { shopMoney { amount } }";
const lineSchema = z.object({
  id: gid,
  quantity: z.number().int(),
  product: z.object({ legacyResourceId: plainId }).nullable(),
  variant: z.object({ legacyResourceId: plainId }).nullable(),
  originalUnitPriceSet: money,
});
const REFUND_LINE_FIELDS = "quantity lineItem { id }";
const refundLineSchema = z.object({ quantity: z.number().int(), lineItem: z.object({ id: gid }) });
const VARIANT_FIELDS =
  "legacyResourceId sku price inventoryQuantity inventoryItem { legacyResourceId unitCost { amount } }";
const variantSchema = z.object({
  legacyResourceId: plainId,
  sku: z.string().nullable(),
  price: z.string(),
  inventoryQuantity: z.number().int().nullable(),
  inventoryItem: z.object({ legacyResourceId: plainId, unitCost: z.object({ amount: z.string() }).nullable() }),
});

const PAGE_INFO = "pageInfo { hasNextPage endCursor }";
const visit = z
  .object({ landingPage: z.string().nullable(), referrerUrl: z.string().nullable() })
  .nullable()
  .default(null);

const orderSchema = z.object({
  id: z.string(),
  legacyResourceId: plainId,
  test: z.boolean(),
  createdAt: instant,
  updatedAt: instant,
  cancelledAt: instant.nullable(),
  displayFinancialStatus: z.string().nullable(),
  currencyCode: z.string(),
  totalPriceSet: money,
  totalDiscountsSet: money.nullable(),
  discountCodes: z.array(z.string()),
  email: z.string().nullable().default(null),
  customer: z
    .object({
      defaultEmailAddress: z.object({ emailAddress: z.string().nullable() }).nullable().default(null),
      defaultPhoneNumber: z.object({ phoneNumber: z.string().nullable() }).nullable().default(null),
    })
    .nullable()
    .default(null),
  customerJourneySummary: z.object({ firstVisit: visit, lastVisit: visit }).nullable().default(null),
  lineItems: connection(lineSchema),
  refunds: z.array(z.object({ id: z.string(), refundLineItems: connection(refundLineSchema) })),
});
type Order = z.infer<typeof orderSchema>;

const ALL_REFUNDS_QUERY = `query AllRefunds($id: ID!) {
  node(id: $id) {
    ... on Order {
      refunds(first: ${INNER_PAGE}) { id refundLineItems(first: 1) { nodes { ${REFUND_LINE_FIELDS} } ${PAGE_INFO} } }
    }
  }
}`;
const allRefundsSchema = z.object({ node: orderSchema.pick({ refunds: true }) });

const ORDERS_QUERY = `query Orders($first: Int!, $after: String, $query: String) {
  orders(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
    nodes {
      id legacyResourceId test createdAt updatedAt cancelledAt displayFinancialStatus currencyCode email discountCodes
      totalPriceSet { shopMoney { amount } }
      totalDiscountsSet { shopMoney { amount } }
      customer { defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
      customerJourneySummary {
        firstVisit { landingPage referrerUrl }
        lastVisit { landingPage referrerUrl }
      }
      lineItems(first: 10) { nodes { ${LINE_FIELDS} } ${PAGE_INFO} }
      refunds(first: ${REFUNDS_SHOWN}) { id refundLineItems(first: 5) { nodes { ${REFUND_LINE_FIELDS} } ${PAGE_INFO} } }
    }
    ${PAGE_INFO}
  }
}`;

const CUSTOMERS_QUERY = `query Customers($first: Int!, $after: String, $query: String) {
  customers(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
    nodes {
      legacyResourceId updatedAt numberOfOrders
      amountSpent { amount }
      defaultEmailAddress { emailAddress marketingState marketingUpdatedAt }
      defaultPhoneNumber { phoneNumber smsMarketingConsent { state updatedAt } }
      defaultAddress { city }
    }
    ${PAGE_INFO}
  }
}`;

const customerSchema = z.object({
  legacyResourceId: plainId,
  updatedAt: instant,
  numberOfOrders: z.union([z.string(), z.number()]).transform(Number),
  amountSpent: z.object({ amount: z.string() }),
  defaultEmailAddress: z
    .object({
      emailAddress: z.string().nullable(),
      marketingState: z.string(),
      marketingUpdatedAt: instant.nullable(),
    })
    .nullable(),
  defaultPhoneNumber: z
    .object({
      phoneNumber: z.string().nullable(),
      smsMarketingConsent: z.object({ state: z.string(), updatedAt: instant.nullable() }),
    })
    .nullable(),
  defaultAddress: z.object({ city: z.string().nullable() }).nullable(),
});

const PRODUCTS_QUERY = `query Products($first: Int!, $after: String, $query: String) {
  products(first: $first, after: $after, query: $query, sortKey: UPDATED_AT) {
    nodes {
      id legacyResourceId title handle status updatedAt
      featuredMedia { preview { image { url } } }
      variants(first: 20) { nodes { ${VARIANT_FIELDS} } ${PAGE_INFO} }
    }
    ${PAGE_INFO}
  }
}`;

const productSchema = z.object({
  id: z.string(),
  legacyResourceId: plainId,
  title: z.string(),
  handle: z.string(),
  status: z.string(),
  updatedAt: instant,
  featuredMedia: z
    .object({ preview: z.object({ image: z.object({ url: z.string() }).nullable() }).nullable() })
    .nullable(),
  variants: connection(variantSchema),
});

async function wholeInner<T>(
  client: ShopifyClient,
  input: {
    readonly owner: { readonly type: string; readonly id: string };
    readonly field: { readonly name: string; readonly nodes: string; readonly schema: z.ZodType<T> };
    readonly first: Inner<T>;
  },
): Promise<readonly T[]> {
  const { owner, field } = input;
  const query = `query More($id: ID!, $first: Int!, $after: String) {
    node(id: $id) { ... on ${owner.type} { items: ${field.name}(first: $first, after: $after) { nodes { ${field.nodes} } ${PAGE_INFO} } } }
  }`;
  const schema = z.object({ node: z.object({ items: connection(field.schema) }) });
  const ask = async (
    after: string | null,
    size: number,
  ): Promise<{ readonly page: Inner<T>; readonly size: number }> => {
    try {
      const { data } = await client.ask({ query, variables: { id: owner.id, first: size, after }, schema });
      return { page: data.node.items, size };
    } catch (error) {
      if (!(error instanceof SourceTooLargeError) || size === 1) throw error;
      return ask(after, smaller(size));
    }
  };
  const more = async (page: Inner<T>, size: number): Promise<readonly T[]> => {
    if (!page.pageInfo.hasNextPage) return page.nodes;
    const next = await ask(page.pageInfo.endCursor, size);
    return [...page.nodes, ...(await more(next.page, next.size))];
  };
  return more(input.first, INNER_PAGE);
}

function inTurn<T, R>(rows: readonly T[], work: (row: T) => Promise<R>): Promise<R[]> {
  return rows.reduce<Promise<R[]>>(
    async (previous, row) => [...(await previous), await work(row)],
    Promise.resolve([]),
  );
}

async function wholeRefunds(client: ShopifyClient, order: Order): Promise<Order["refunds"]> {
  if (order.refunds.length < REFUNDS_SHOWN) return order.refunds;
  const { data } = await client.ask({
    query: ALL_REFUNDS_QUERY,
    variables: { id: order.id },
    schema: allRefundsSchema,
  });
  return data.node.refunds;
}

async function orderRecord(client: ShopifyClient, order: Order) {
  const lines = await wholeInner(client, {
    owner: { type: "Order", id: order.id },
    field: { name: "lineItems", nodes: LINE_FIELDS, schema: lineSchema },
    first: order.lineItems,
  });
  const refunds = await inTurn(await wholeRefunds(client, order), (refund) =>
    wholeInner(client, {
      owner: { type: "Refund", id: refund.id },
      field: { name: "refundLineItems", nodes: REFUND_LINE_FIELDS, schema: refundLineSchema },
      first: refund.refundLineItems,
    }),
  );
  const journey = order.customerJourneySummary;
  const session = journey?.lastVisit ?? journey?.firstVisit ?? null;
  return {
    key: order.legacyResourceId,
    data: {
      id: order.legacyResourceId,
      created_at: order.createdAt,
      updated_at: order.updatedAt,
      cancelled_at: order.cancelledAt,
      financial_status: (order.displayFinancialStatus ?? "unknown").toLowerCase(),
      currency: order.currencyCode,
      total_price: order.totalPriceSet,
      total_discounts: order.totalDiscountsSet ?? "0",
      discount_codes: order.discountCodes.filter((code) => code !== "").map((code) => ({ code })),
      landing_site: session?.landingPage ?? null,
      referring_site: session?.referrerUrl ?? null,
      email: order.email,
      customer:
        order.customer === null
          ? null
          : {
              email: order.customer.defaultEmailAddress?.emailAddress ?? null,
              phone: order.customer.defaultPhoneNumber?.phoneNumber ?? null,
            },
      line_items: lines
        .filter((line) => line.quantity > 0)
        .map((line) => ({
          id: line.id,
          product_id: line.product?.legacyResourceId ?? null,
          variant_id: line.variant?.legacyResourceId ?? null,
          quantity: line.quantity,
          price: line.originalUnitPriceSet,
        })),
      refunds: refunds.map((refunded) => ({
        refund_line_items: refunded.map((line) => ({ line_item_id: line.lineItem.id, quantity: line.quantity })),
      })),
    },
  };
}

function customerRecord(customer: z.infer<typeof customerSchema>) {
  const email = customer.defaultEmailAddress;
  const phone = customer.defaultPhoneNumber;
  return {
    key: customer.legacyResourceId,
    data: {
      id: customer.legacyResourceId,
      updated_at: customer.updatedAt,
      email: email?.emailAddress ?? null,
      phone: phone?.phoneNumber ?? null,
      orders_count: customer.numberOfOrders,
      total_spent: customer.amountSpent.amount,
      email_marketing_consent:
        email === null
          ? null
          : { state: email.marketingState.toLowerCase(), consent_updated_at: email.marketingUpdatedAt },
      sms_marketing_consent:
        phone === null
          ? null
          : {
              state: phone.smsMarketingConsent.state.toLowerCase(),
              consent_updated_at: phone.smsMarketingConsent.updatedAt,
            },
      default_address: customer.defaultAddress,
    },
  };
}

async function productRecords(client: ShopifyClient, product: z.infer<typeof productSchema>) {
  const variants = await wholeInner(client, {
    owner: { type: "Product", id: product.id },
    field: { name: "variants", nodes: VARIANT_FIELDS, schema: variantSchema },
    first: product.variants,
  });
  const image = product.featuredMedia?.preview?.image ?? null;
  return {
    product: {
      key: product.legacyResourceId,
      data: {
        id: product.legacyResourceId,
        title: product.title,
        handle: product.handle,
        status: product.status.toLowerCase(),
        image: image === null ? null : { src: image.url },
        variants: variants.map((variant) => ({
          id: variant.legacyResourceId,
          sku: variant.sku,
          price: variant.price,
          inventory_item_id: variant.inventoryItem.legacyResourceId,
          inventory_quantity: variant.inventoryQuantity,
        })),
      },
    },
    items: variants.map((variant) => ({
      key: variant.inventoryItem.legacyResourceId,
      data: { id: variant.inventoryItem.legacyResourceId, cost: variant.inventoryItem.unitCost?.amount ?? null },
    })),
  };
}

const changesSchema = z.object({
  from: instant.nullable(),
  high: instant.nullable(),
  after: z.string().nullable(),
  read: z.number().int().nonnegative(),
  rewoundAt: instant,
  savedAt: instant,
  size: z.number().int().positive(),
});
type Changes = z.infer<typeof changesSchema>;

type Rewind = { readonly kind: "days"; readonly days: number } | { readonly kind: "start" };

export function planChanges(
  previous: Changes | null,
  input: { readonly now: Date; readonly since: Date | null; readonly rewind: Rewind; readonly size: number },
): Changes {
  const { now, since, rewind, size } = input;
  const at = now.toISOString();
  const begun = { after: null, read: 0, savedAt: at, size };
  if (previous?.high == null) {
    return { ...begun, from: since?.toISOString() ?? null, high: null, rewoundAt: at };
  }
  const high = Date.parse(previous.high);
  if (now.getTime() - Date.parse(previous.rewoundAt) < LIMITS.directCursorHours * HOUR_MS) {
    return {
      ...begun,
      from: new Date(high - OVERLAP_MS).toISOString(),
      high: previous.high,
      rewoundAt: previous.rewoundAt,
    };
  }
  const from =
    rewind.kind === "start"
      ? (since?.toISOString() ?? null)
      : new Date(high - rewind.days * LIMITS.directCursorHours * HOUR_MS).toISOString();
  return { ...begun, from, high: previous.high, rewoundAt: at };
}

function later(left: string | null, right: string | null): string | null {
  if (left === null || right === null) return left ?? right;
  return Date.parse(left) >= Date.parse(right) ? left : right;
}

type ChangePage = {
  readonly pulled: PulledPage<Changes>["pulled"];
  readonly read: number;
  readonly newest: string | null;
  readonly next: string | null;
};

function changePull(input: {
  readonly name: string;
  readonly now: () => Date;
  readonly since: Date | null;
  readonly rewind: Rewind;
  readonly size: number;
  readonly read: (request: {
    readonly first: number;
    readonly after: string | null;
    readonly query: string | null;
  }) => Promise<ChangePage>;
}): StreamPull {
  const page = async (state: Changes): Promise<PulledPage<Changes>> => {
    const now = input.now();
    const stale = now.getTime() - Date.parse(state.savedAt) > LIMITS.directCursorHours * HOUR_MS;
    const current = stale ? { ...state, after: null } : state;
    const query = current.from === null ? null : `updated_at:>='${current.from}'`;
    let answer: ChangePage;
    try {
      answer = await input.read({ first: current.size, after: current.after, query });
    } catch (error) {
      if (!(error instanceof SourceTooLargeError) || current.size === 1) throw error;
      return { pulled: [], state: { ...current, size: smaller(current.size) }, done: false };
    }
    const read = current.read + answer.read;
    const moved =
      answer.newest !== null && (current.from === null || Date.parse(answer.newest) > Date.parse(current.from));
    const restart = answer.next !== null && read >= LIMITS.directWindowRecords && moved;
    return {
      pulled: answer.pulled,
      done: answer.next === null,
      state: {
        ...current,
        high: later(current.high, answer.newest),
        from: restart ? answer.newest : current.from,
        after: restart ? null : answer.next,
        read: restart ? 0 : read,
        savedAt: now.toISOString(),
      },
    };
  };
  return definePull({
    name: input.name,
    state: changesSchema,
    begin: (previous) => planChanges(previous, { ...input, now: input.now() }),
    page,
  });
}

export function shopifyStreams(client: ShopifyClient, now: () => Date): readonly StreamPull[] {
  const listed = <T extends { readonly updatedAt: string }>(list: {
    nodes: readonly T[];
    pageInfo: z.infer<typeof pageInfo>;
  }) => ({
    read: list.nodes.length,
    newest: list.nodes.reduce<string | null>((newest, node) => later(newest, node.updatedAt), null),
    next: list.pageInfo.hasNextPage ? list.pageInfo.endCursor : null,
  });
  const backfillFrom = new Date(now().getTime() - LIMITS.directBackfillDays * LIMITS.directCursorHours * HOUR_MS);
  return [
    changePull({
      name: "products",
      now,
      since: null,
      rewind: { kind: "start" },
      size: 25,
      read: async (variables) => {
        const { data } = await client.ask({
          query: PRODUCTS_QUERY,
          variables,
          schema: z.object({ products: connection(productSchema) }),
        });
        const rows = await inTurn(data.products.nodes, (product) => productRecords(client, product));
        return {
          ...listed(data.products),
          pulled: [
            { stream: "inventory_items", records: rows.flatMap((row) => row.items) },
            { stream: "products", records: rows.map((row) => row.product) },
          ],
        };
      },
    }),
    changePull({
      name: "orders",
      now,
      since: backfillFrom,
      rewind: { kind: "days", days: LIMITS.directRewindDays },
      size: 25,
      read: async (variables) => {
        const { data } = await client.ask({
          query: ORDERS_QUERY,
          variables,
          schema: z.object({ orders: connection(orderSchema) }),
        });
        const real = data.orders.nodes.filter((order) => !order.test);
        return {
          ...listed(data.orders),
          pulled: [{ stream: "orders", records: await inTurn(real, (order) => orderRecord(client, order)) }],
        };
      },
    }),
    changePull({
      name: "customers",
      now,
      since: null,
      rewind: { kind: "days", days: LIMITS.directRewindDays },
      size: 100,
      read: async (variables) => {
        const { data } = await client.ask({
          query: CUSTOMERS_QUERY,
          variables,
          schema: z.object({ customers: connection(customerSchema) }),
        });
        return {
          ...listed(data.customers),
          pulled: [{ stream: "customers", records: data.customers.nodes.map(customerRecord) }],
        };
      },
    }),
  ];
}

import { DEFAULT_CURRENCY, testPassed, type SourceTest, type SourceTestStep } from "@citeladder/core";
import { directSource, recordSourceTest, type SourceRef } from "@citeladder/db";
import { z } from "zod";
import { loadAccess, type AccessOf, type DirectDeps, type SourceAccess } from "./access.ts";
import { googleClient } from "./google.ts";
import { metaClient } from "./meta.ts";
import { shopifyClient } from "./shopify.ts";

type Step = SourceTestStep;
type Checks = AsyncGenerator<Step, void>;

const ok = (name: string, detail: string): Step => ({ name, state: "ok", detail });
const warning = (name: string, detail: string): Step => ({ name, state: "warning", detail });
const failed = (name: string, detail: string): Step => ({ name, state: "failed", detail });

function currencyStep(currency: string): Step {
  return currency === DEFAULT_CURRENCY
    ? ok("Currency", currency)
    : failed("Currency", `The account reports in ${currency}. Only ${DEFAULT_CURRENCY} accounts can be loaded`);
}

function zoneStep(zone: string, clientZone: string): Step {
  const offset = (timeZone: string) =>
    new Intl.DateTimeFormat("en", { timeZone, timeZoneName: "longOffset" })
      .formatToParts(new Date())
      .find((part) => part.type === "timeZoneName")?.value;
  try {
    if (offset(zone) === offset(clientZone)) return ok("Time zone", zone);
  } catch {
    return warning("Time zone", `The account uses ${zone}, which cannot be compared with ${clientZone}`);
  }
  return warning("Time zone", `The account uses ${zone} but the client uses ${clientZone}, so daily totals can differ`);
}

const NEEDED_SCOPES = ["read_orders", "read_products", "read_customers", "read_inventory"];
const shopSchema = z.object({
  shop: z.object({ name: z.string(), currencyCode: z.string(), ianaTimezone: z.string() }),
  currentAppInstallation: z.object({ accessScopes: z.array(z.object({ handle: z.string() })) }),
});
const customerProbe = z.object({
  customers: z.object({
    nodes: z.array(z.object({ defaultEmailAddress: z.object({ emailAddress: z.string().nullable() }).nullable() })),
  }),
});

async function* shopifyChecks(deps: DirectDeps, access: AccessOf<"shopify">, clientZone: string): Checks {
  const client = shopifyClient(access, deps);
  const { data } = await client.ask({
    query: "query Shop { shop { name currencyCode ianaTimezone } currentAppInstallation { accessScopes { handle } } }",
    variables: {},
    schema: shopSchema,
  });
  yield ok("Sign-in", data.shop.name);
  const scopes = new Set(data.currentAppInstallation.accessScopes.map((scope) => scope.handle));
  const missing = NEEDED_SCOPES.filter((scope) => !scopes.has(scope) && !scopes.has(scope.replace("read_", "write_")));
  if (missing.length > 0) {
    yield failed("Permissions", `Add ${missing.join(", ")} to the app, release it and approve it on the store`);
    return;
  }
  yield ok("Permissions", "Orders, products, customers and stock");
  yield scopes.has("read_all_orders")
    ? ok("Order history", "All orders")
    : warning("Order history", "Only the last 60 days. Add read_all_orders to load a full year");
  yield currencyStep(data.shop.currencyCode);
  yield zoneStep(data.shop.ianaTimezone, clientZone);
  const probe = await client.ask({
    query: "query Probe { customers(first: 1) { nodes { defaultEmailAddress { emailAddress } } } }",
    variables: {},
    schema: customerProbe,
  });
  yield probe.hidden
    ? warning("Customer contacts", "Hidden. Request protected customer data access (email and phone) for the app")
    : ok("Customer contacts", "Email and phone can be read");
}

const accountSchema = z.object({
  name: z.string().default(""),
  currency: z.string(),
  timezone_name: z.string(),
  account_status: z.number(),
});
const permissionsSchema = z.object({ data: z.array(z.object({ permission: z.string(), status: z.string() })) });
const throttleSchema = z.object({ ads_api_access_tier: z.string() });
const ACTIVE_ACCOUNT = 1;

function metaTier(headers: Headers): string | null {
  try {
    return throttleSchema.parse(JSON.parse(headers.get("x-fb-ads-insights-throttle") ?? "")).ads_api_access_tier;
  } catch {
    return null;
  }
}

async function* metaChecks(deps: DirectDeps, access: AccessOf<"facebook_marketing">, clientZone: string): Checks {
  const client = metaClient(access, deps);
  const { data: permissions } = await client.get({ path: "/me/permissions", query: {}, schema: permissionsSchema });
  yield ok("Sign-in", "Meta accepted the token");
  const granted = new Set(
    permissions.data.filter((entry) => entry.status === "granted").map((entry) => entry.permission),
  );
  if (!granted.has("ads_read") && !granted.has("ads_management")) {
    yield failed("Permissions", "The token needs ads_read. Create it again with that permission");
    return;
  }
  yield granted.has("ads_management")
    ? ok("Permissions", "Read ads and make approved changes")
    : warning("Permissions", "Read only. Approved budget changes need ads_management");
  const { data: account } = await client.get({
    path: `/act_${access.accountId}`,
    query: { fields: "name,currency,timezone_name,account_status" },
    schema: accountSchema,
  });
  yield account.account_status === ACTIVE_ACCOUNT
    ? ok("Ad account", account.name)
    : warning("Ad account", `${account.name} is not active in Meta (status ${account.account_status})`);
  yield currencyStep(account.currency);
  yield zoneStep(account.timezone_name, clientZone);
  const { headers } = await client.get({
    path: `/act_${access.accountId}/insights`,
    query: { level: "account", date_preset: "yesterday", fields: "spend", limit: "1" },
    schema: z.object({ data: z.array(z.unknown()) }),
  });
  yield metaTier(headers) === "development_access"
    ? warning("Ad results", "Readable, but the Meta app has Limited access, so large accounts load slowly")
    : ok("Ad results", "Daily results can be read");
}

const customerRow = z.object({
  customer: z.object({
    descriptiveName: z.string().default(""),
    currencyCode: z.string(),
    timeZone: z.string(),
    manager: z.boolean().default(false),
  }),
});

async function* googleChecks(deps: DirectDeps, access: AccessOf<"google_ads">, clientZone: string): Checks {
  const { rows } = await googleClient(access, deps).search({
    query:
      "SELECT customer.descriptive_name, customer.currency_code, customer.time_zone, customer.manager FROM customer LIMIT 1",
    pageToken: null,
    row: customerRow,
  });
  const customer = rows[0]?.customer;
  if (customer === undefined) {
    yield failed("Ad account", "Google Ads returned no account for this customer ID");
    return;
  }
  yield ok("Sign-in", "Google accepted the credentials");
  yield customer.manager
    ? failed("Ad account", "This is a manager account. Enter the client's own customer ID, and this one as manager ID")
    : ok("Ad account", customer.descriptiveName);
  yield currencyStep(customer.currencyCode);
  yield zoneStep(customer.timeZone, clientZone);
}

function checksFor(deps: DirectDeps, access: SourceAccess, clientZone: string): Checks {
  switch (access.source) {
    case "shopify":
      return shopifyChecks(deps, access, clientZone);
    case "facebook_marketing":
      return metaChecks(deps, access, clientZone);
    case "google_ads":
      return googleChecks(deps, access, clientZone);
    default: {
      const unreachable: never = access;
      return unreachable;
    }
  }
}

export type TestOutcome =
  { readonly kind: "missing" } | { readonly kind: "replaced" } | { readonly kind: "tested"; readonly test: SourceTest };

export async function testDirectSource(
  deps: DirectDeps,
  input: SourceRef & { readonly timeZone: string; readonly refusal: string | null },
): Promise<TestOutcome & { readonly connectionId?: string }> {
  const row = await directSource(deps.db, input);
  if (row === null) return { kind: "missing" };
  const steps: Step[] = [];
  if (input.refusal !== null) steps.push(failed("Data loading", input.refusal));
  else {
    try {
      const access = await loadAccess(deps, row);
      for await (const step of checksFor(deps, access, input.timeZone)) steps.push(step);
    } catch (error) {
      const next = steps.length === 0 ? "Sign-in" : "Reading data";
      steps.push(failed(next, error instanceof Error ? error.message : String(error)));
    }
  }
  const test = { steps };
  const saved = await recordSourceTest(deps.db, {
    ...input,
    test,
    at: deps.now(),
    credentialsSetAt: row.credentialsSetAt,
  });
  return saved ? { kind: "tested", test, connectionId: row.connectionId } : { kind: "replaced" };
}

export function firstFailure(test: SourceTest): string | null {
  if (testPassed(test)) return null;
  const step = test.steps.find((entry) => entry.state === "failed");
  return step === undefined ? "The connection test did not finish" : `${step.name}: ${step.detail}`;
}

import {
  clientEnvName,
  DEFAULT_META_GRAPH_BASE,
  directSettingsSchema,
  normalizeAccount,
  SOURCE_SECRET_PREFIXES,
  testPassed,
  type DirectSettings,
  type DirectSource,
} from "@citeladder/core";
import { eq } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { clients, connections, directSources } from "./schema.ts";
import type { SecretBox } from "./sealing.ts";
import { loadSecret } from "./secrets.ts";

type Values = Readonly<Record<string, string | undefined>>;
export type DirectAccount = {
  readonly clientId: string;
  readonly source: DirectSource;
  readonly account: string;
  readonly settings: DirectSettings;
  readonly passed: boolean;
};

export async function directAccounts(
  db: Pick<Database, "select">,
  clientId: string | null,
): Promise<readonly DirectAccount[]> {
  const rows = await db
    .select({
      clientId: directSources.clientId,
      source: directSources.source,
      account: connections.externalRef,
      settings: directSources.settings,
      test: directSources.test,
    })
    .from(directSources)
    .innerJoin(connections, eq(connections.id, directSources.connectionId))
    .innerJoin(clients, eq(clients.id, directSources.clientId))
    .where(clientId === null ? eq(clients.active, true) : eq(directSources.clientId, clientId));
  return rows.map(({ test, ...row }) => ({
    ...row,
    account: normalizeAccount(row.source, row.account) ?? row.account,
    settings: directSettingsSchema.parse(row.settings),
    passed: test !== null && testPassed(test),
  }));
}

const secretNames = (row: DirectAccount) =>
  SOURCE_SECRET_PREFIXES[row.source].map((prefix) => clientEnvName({ prefix, clientSlug: row.clientId }));

export async function accountSecrets(
  db: Database,
  input: { readonly box: SecretBox; readonly accounts: readonly DirectAccount[] },
): Promise<Values> {
  const entries = await Promise.all(
    input.accounts
      .flatMap(secretNames)
      .map(async (name) => ({ name, value: await loadSecret(db, { box: input.box, name }) })),
  );
  return Object.fromEntries(entries.map(({ name, value }) => [name, value ?? ""]));
}

function pageOf(row: DirectAccount, env: Values): string {
  if (row.settings.pageId !== null) return row.settings.pageId;
  const own = (prefix: string) => env[clientEnvName({ prefix, clientSlug: row.clientId })]?.trim() ?? "";
  return normalizeAccount(row.source, own("META_AD_ACCOUNT")) === row.account ? own("META_PAGE_ID") : "";
}

function accountSettings(row: DirectAccount, env: Values): Values {
  const named = (prefix: string, value: string | null) => ({
    [clientEnvName({ prefix, clientSlug: row.clientId })]: value ?? "",
  });
  switch (row.source) {
    case "shopify":
      return {};
    case "facebook_marketing":
      return { ...named("META_AD_ACCOUNT", row.account), ...named("META_PAGE_ID", pageOf(row, env)) };
    case "google_ads":
      return {
        ...named("GOOGLE_ADS_CUSTOMER_ID", row.account),
        ...named("GOOGLE_ADS_LOGIN_CUSTOMER_ID", row.settings.managerId),
        ...named("GOOGLE_ADS_CLIENT_ID", row.settings.clientId),
      };
    default: {
      const unreachable: never = row.source;
      return unreachable;
    }
  }
}

export function withDirectAccounts(
  env: Values,
  input: { readonly accounts: readonly DirectAccount[]; readonly secrets: Values },
): Values {
  const connected = input.accounts.flatMap((row) => {
    const sealed = row.source === "shopify" ? [] : secretNames(row).map((name) => [name, input.secrets[name] ?? ""]);
    const values = [...Object.entries(accountSettings(row, env)), ...sealed];
    return row.passed ? values : values.map(([name]) => [name, ""]);
  });
  const meta = input.accounts.some((row) => row.source === "facebook_marketing");
  const defaults = Object.entries(meta ? { META_GRAPH_BASE_URL: DEFAULT_META_GRAPH_BASE } : {});
  const unset = defaults.filter(([name]) => (env[name]?.trim() ?? "") === "");
  return { ...env, ...Object.fromEntries([...unset, ...connected]) };
}

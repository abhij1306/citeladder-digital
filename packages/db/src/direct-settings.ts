import {
  clientSecretName,
  DEFAULT_META_GRAPH_BASE,
  directSettingsSchema,
  normalizeAccount,
  SOURCE_SECRET_PREFIXES,
  type DirectSource,
} from "@citeladder/core";
import { eq } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { clients, connections, directSources } from "./schema.ts";

type Values = Readonly<Record<string, string | undefined>>;
export type DirectAccount = {
  readonly clientId: string;
  readonly source: DirectSource;
  readonly account: string;
  readonly settings: (typeof directSources.$inferSelect)["settings"];
};

export async function directAccounts(db: Database, clientId: string | null): Promise<DirectAccount[]> {
  return db
    .select({
      clientId: directSources.clientId,
      source: directSources.source,
      account: connections.externalRef,
      settings: directSources.settings,
    })
    .from(directSources)
    .innerJoin(connections, eq(connections.id, directSources.connectionId))
    .innerJoin(clients, eq(clients.id, directSources.clientId))
    .where(clientId === null ? eq(clients.active, true) : eq(directSources.clientId, clientId));
}

function accountSettings(row: DirectAccount): Values {
  const named = (prefix: string, value: string | null) => ({ [clientSecretName(prefix, row.clientId)]: value ?? "" });
  const account = normalizeAccount(row.source, row.account) ?? row.account;
  const settings = directSettingsSchema.parse(row.settings);
  switch (row.source) {
    case "shopify":
      return {};
    case "facebook_marketing":
      return {
        ...named("META_AD_ACCOUNT", account),
        ...(settings.pageId === null ? {} : named("META_PAGE_ID", settings.pageId)),
      };
    case "google_ads":
      return {
        ...named("GOOGLE_ADS_CUSTOMER_ID", account),
        ...named("GOOGLE_ADS_LOGIN_CUSTOMER_ID", settings.managerId),
        ...named("GOOGLE_ADS_CLIENT_ID", settings.clientId),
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
    const names = SOURCE_SECRET_PREFIXES[row.source].map((prefix) => clientSecretName(prefix, row.clientId));
    const sealed = row.source === "shopify" ? [] : names.map((name) => [name, input.secrets[name] ?? ""]);
    return [...Object.entries(accountSettings(row)), ...sealed];
  });
  const meta = input.accounts.some((row) => row.source === "facebook_marketing");
  const defaults = Object.entries(meta ? { META_GRAPH_BASE_URL: DEFAULT_META_GRAPH_BASE } : {});
  const unset = defaults.filter(([name]) => (env[name]?.trim() ?? "") === "");
  return { ...env, ...Object.fromEntries([...unset, ...connected]) };
}

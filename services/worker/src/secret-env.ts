import { isServiceKeySecret, type Logger } from "@citeladder/core";
import { loadSecrets, secretBox, type Database, type SecretBox } from "@citeladder/db";

export const STORED_SECRET_OWNERS = [
  "META",
  "GOOGLE_ADS",
  "SHOPIFY",
  "GA4",
  "LISTMONK",
  "CHATWOOT",
  "N8N",
  "TWENTY",
  "POSTIZ",
  "WHATSAPP",
  "MEDIA",
  "CITELADDER",
  "FLIPKART",
  "AMAZON",
  "SEARCHAPI",
] as const;
export const CLIENT_SETTING_PREFIXES = [
  "META_AD_ACCOUNT",
  "META_PAGE_ID",
  "N8N_FLOW_SETTINGS",
  "N8N_FLOW_CREDENTIALS",
  "CHATWOOT_ACCOUNT_ID",
  "GOOGLE_ADS_CUSTOMER_ID",
  "GA4_PROPERTY_ID",
  "CITELADDER_PROJECT_ID",
  "FLIPKART_APP_ID",
  "AMAZON_ADS_PROFILE_ID",
] as const;
const STORED_SECRET_SHAPE = /^(?:[A-Z0-9]+_)+(?:TOKEN|API_KEY|API_USER|CLIENT_SECRET)(?:_[A-Z0-9]+)*$/;

export function isStoredSecretName(name: string): boolean {
  return (
    STORED_SECRET_SHAPE.test(name) &&
    STORED_SECRET_OWNERS.some((owner) => name.startsWith(`${owner}_`)) &&
    !CLIENT_SETTING_PREFIXES.some((prefix) => name.startsWith(`${prefix}_`))
  );
}

export function boxFromEnv(env: NodeJS.ProcessEnv): SecretBox | null {
  const key = env["APP_ENCRYPTION_KEY"]?.trim() ?? "";
  return key === "" ? null : secretBox(key);
}

export async function withStoredSecrets(
  db: Database,
  input: { readonly env: NodeJS.ProcessEnv; readonly logger: Logger },
): Promise<NodeJS.ProcessEnv> {
  const box = boxFromEnv(input.env);
  if (box === null) {
    input.logger.warn("APP_ENCRYPTION_KEY is not set: platform tokens come from the environment only");
    return input.env;
  }
  const stored = await loadSecrets(db, box);
  const entries = Object.entries(stored.values);
  const usable = entries.filter(([name]) => isStoredSecretName(name) && !isServiceKeySecret(name));
  const ignored = entries.length - usable.length;
  if (stored.unreadable.length > 0) {
    input.logger.error("stored secrets cannot be decrypted with APP_ENCRYPTION_KEY", {
      names: stored.unreadable.join(","),
    });
  }
  const fromEnv = usable.filter(([name]) => (input.env[name]?.trim() ?? "") !== "").map(([name]) => name);
  if (fromEnv.length > 0) {
    input.logger.warn("the environment overrides stored tokens", { names: fromEnv.join(",") });
  }
  input.logger.info("stored secrets loaded", { loaded: usable.length, ignored, unreadable: stored.unreadable.length });
  const unset = usable.filter(([name]) => !fromEnv.includes(name));
  return { ...input.env, ...Object.fromEntries(unset) };
}

function unquoted(value: string): string {
  const quoted = /^'(.*)'$/.exec(value) ?? /^"(.*)"$/.exec(value);
  return quoted?.[1] ?? value;
}

export function importLines(input: string): [string, string][] {
  const lines = input.split("\n").flatMap((line): [string, string][] => {
    const separator = line.indexOf("=");
    if (separator < 1) return [];
    const name = line.slice(0, separator).trim();
    const value = unquoted(line.slice(separator + 1).trim());
    return isStoredSecretName(name) && value !== "" ? [[name, value]] : [];
  });
  return [...new Map(lines)];
}

import type { Logger } from "@citeladder/core";
import { loadSecrets, secretBox, type Database, type SecretBox } from "@citeladder/db";

export const STORED_SECRET_PATTERN =
  /^(META|GOOGLE_ADS|SHOPIFY|GA4|LISTMONK|CHATWOOT|N8N|TWENTY|POSTIZ|WHATSAPP)_([A-Z0-9]+_)*(TOKEN|API_KEY|API_USER|SECRET|PASSWORD)(_[A-Z0-9]+)*$/;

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
  const usable = entries.filter(([name]) => STORED_SECRET_PATTERN.test(name));
  const ignored = entries.length - usable.length;
  if (stored.unreadable.length > 0) {
    input.logger.error("stored secrets cannot be decrypted with APP_ENCRYPTION_KEY", {
      names: stored.unreadable.join(","),
    });
  }
  input.logger.info("stored secrets loaded", { loaded: usable.length, ignored, unreadable: stored.unreadable.length });
  return { ...input.env, ...Object.fromEntries(usable) };
}

function unquoted(value: string): string {
  const quoted = /^'(.*)'$/.exec(value) ?? /^"(.*)"$/.exec(value);
  return quoted?.[1] ?? value;
}

export function importLines(input: string): [string, string][] {
  return input.split("\n").flatMap((line): [string, string][] => {
    const separator = line.indexOf("=");
    if (separator < 1) return [];
    const name = line.slice(0, separator).trim();
    const value = unquoted(line.slice(separator + 1).trim());
    return STORED_SECRET_PATTERN.test(name) && value !== "" ? [[name, value]] : [];
  });
}

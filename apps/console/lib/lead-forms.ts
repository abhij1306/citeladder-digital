import { formatLocalDateTime, type AdPlatform } from "@citeladder/core";
import type { LeadFormSetup } from "@citeladder/db";

export type LeadFormStatus = { readonly tone: "plain" | "problem"; readonly text: string };

const ACCOUNT_NAMES: Readonly<Record<AdPlatform, string>> = { meta: "Meta", google: "Google Ads" };

export function leadFormStatus({ platforms, sync }: LeadFormSetup, timeZone: string): LeadFormStatus {
  if (sync !== null && sync.note !== null) return { tone: "problem", text: `${sync.note}.`.replace(/\.\.$/, ".") };
  if (platforms.length === 0) {
    return { tone: "plain", text: "Connect Meta or Google Ads under Connections and agents first." };
  }
  const accounts = platforms.map((platform) => ACCOUNT_NAMES[platform]).join(" and ");
  if (sync === null) return { tone: "plain", text: `Off. ${accounts} can be read once this is on.` };
  return {
    tone: "plain",
    text:
      sync.readAt === null
        ? `On. ${accounts} will be read within the hour, starting with the last 7 days.`
        : `On. ${accounts} last read ${formatLocalDateTime(sync.readAt, timeZone)}.`,
  };
}

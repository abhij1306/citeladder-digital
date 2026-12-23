import { formatLocalDateTime, LIMITS, type AdPlatform } from "@citeladder/core";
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
  const waiting = platforms.filter((platform) => sync.readAt[platform] === null);
  if (waiting.length > 0) {
    const unread = waiting.map((platform) => ACCOUNT_NAMES[platform]).join(" and ");
    return {
      tone: "plain",
      text: `On. ${unread} will be read within the hour, starting ${LIMITS.formLeadBackfillDays} days before this was turned on.`,
    };
  }
  const reads = platforms.map((platform) => sync.readAt[platform]?.getTime() ?? 0);
  const last = formatLocalDateTime(new Date(Math.min(...reads)), timeZone);
  return { tone: "plain", text: `On. ${accounts} last read ${last}.` };
}

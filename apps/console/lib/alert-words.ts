import type { AlertChannel, AlertThreshold } from "@citeladder/core";

export const ALERT_CHANNEL_NAMES: Readonly<Record<AlertChannel, string>> = { email: "Email", whatsapp: "WhatsApp" };

export function limitText(value: number, unit: AlertThreshold["unit"]): string {
  if (unit === "percent") return `${value}%`;
  return value === 1 ? "1 day" : `${value} days`;
}

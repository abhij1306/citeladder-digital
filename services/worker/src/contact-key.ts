import { createHmac } from "node:crypto";

export type ContactKeyer = (emailOrPhone: string) => string;

const COUNTRY_CODE = "91";
const NATIONAL_DIGITS = 10;

function phoneE164(value: string): string {
  const digits = value.replaceAll(/\D/g, "");
  if (value.startsWith("+")) return `+${digits}`;
  const national = digits.replace(/^0+/, "");
  if (national.length === NATIONAL_DIGITS) return `+${COUNTRY_CODE}${national}`;
  return `+${national}`;
}

function normalized(value: string): string {
  const trimmed = value.trim().toLowerCase();
  return trimmed.includes("@") ? trimmed : phoneE164(trimmed);
}

export function contactKeyer(secret: string, clientId: string): ContactKeyer {
  const salt = createHmac("sha256", secret).update(`contact_key:${clientId}`).digest();
  return (value) => createHmac("sha256", salt).update(normalized(value)).digest("hex");
}

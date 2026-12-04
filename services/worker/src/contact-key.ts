import { createHmac } from "node:crypto";

export type ContactKeyer = (emailOrPhone: string) => string;

function normalized(value: string): string {
  const trimmed = value.trim().toLowerCase();
  if (trimmed.includes("@")) return trimmed;
  const digits = trimmed.replaceAll(/\D/g, "");
  return trimmed.startsWith("+") ? `+${digits}` : digits;
}

export function contactKeyer(secret: string, clientId: string): ContactKeyer {
  const salt = createHmac("sha256", secret).update(`contact_key:${clientId}`).digest();
  return (value) => createHmac("sha256", salt).update(normalized(value)).digest("hex");
}

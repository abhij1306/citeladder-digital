import { and, eq, inArray, sql } from "drizzle-orm";
import type { CleanTables } from "./clean-schema.ts";
import type { Database } from "./connection.ts";
import type { ContactKeyer } from "./contact-key.ts";

export type ConsentGate = {
  readonly withoutEmailConsent: (emails: readonly string[]) => Promise<number>;
  readonly withoutWhatsappConsent: (phones: readonly string[]) => Promise<number>;
};

async function withoutConsent(
  scope: { readonly db: Database; readonly tables: CleanTables; readonly contactKey: ContactKeyer },
  input: { readonly values: readonly string[]; readonly channel: "email" | "whatsapp" },
): Promise<number> {
  const keys = [...new Set(input.values.map(scope.contactKey))];
  if (keys.length === 0) return 0;
  const contacts = scope.tables.contacts;
  const optIn = input.channel === "email" ? contacts.emailOptIn : contacts.waOptIn;
  const consented = await scope.db
    .select({ contactKey: contacts.contactKey })
    .from(contacts)
    .where(
      and(
        inArray(contacts.contactKey, keys),
        eq(optIn, true),
        sql`${contacts.consentAt} is not null`,
        sql`${contacts.consentSource} is not null`,
      ),
    );
  return keys.length - consented.length;
}

export function consentGate(scope: {
  readonly db: Database;
  readonly tables: CleanTables;
  readonly contactKey: ContactKeyer;
}): ConsentGate {
  return {
    withoutEmailConsent: (emails) => withoutConsent(scope, { values: emails, channel: "email" }),
    withoutWhatsappConsent: (phones) => withoutConsent(scope, { values: phones, channel: "whatsapp" }),
  };
}

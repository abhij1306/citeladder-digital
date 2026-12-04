import type { CleanTables, Database } from "@citeladder/db";
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { ContactKeyer } from "./contact-key.ts";

type Contacts = CleanTables["contacts"];

export const CONSENT_COLUMNS = ["emailOptIn", "waOptIn", "consentAt", "consentSource"] as const;

function consentIsNewer(table: Contacts, ownSource: string | null): SQL {
  const at = `"${table.consentAt.name}"`;
  const source = `"${table.consentSource.name}"`;
  const newer = sql.raw(
    `(excluded.${at} is not null and (contacts.${at} is null or excluded.${at} >= contacts.${at}))`,
  );
  if (ownSource === null) return newer;
  const ownRow = sql.raw("contacts." + at + " is null or contacts." + source);
  return sql`(${newer} or ${ownRow} = ${ownSource})`;
}

export function newestConsentSet(table: Contacts, ownSource: string | null): Record<string, SQL> {
  const newer = consentIsNewer(table, ownSource);
  return Object.fromEntries(
    CONSENT_COLUMNS.map((key) => {
      const column = `"${table[key].name}"`;
      const incoming = sql.raw("excluded." + column);
      const stored = sql.raw("contacts." + column);
      return [key, sql`case when ${newer} then ${incoming} else ${stored} end`];
    }),
  );
}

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

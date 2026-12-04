import type { CleanTables } from "@citeladder/db";
import { sql, type SQL } from "drizzle-orm";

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

import { LIMITS } from "@citeladder/core";
import { and, count, eq, inArray, sql } from "drizzle-orm";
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
  const contacts = scope.tables.contacts;
  const optIn = input.channel === "email" ? contacts.emailOptIn : contacts.waOptIn;
  const size = LIMITS.consentKeysPerQuery;
  const chunks = Array.from({ length: Math.ceil(keys.length / size) }, (_, index) =>
    keys.slice(index * size, (index + 1) * size),
  );
  const counts = await Promise.all(
    chunks.map(async (chunk) => {
      const [row] = await scope.db
        .select({ consented: count() })
        .from(contacts)
        .where(
          and(
            inArray(contacts.contactKey, chunk),
            eq(optIn, true),
            sql`${contacts.consentAt} is not null`,
            sql`${contacts.consentSource} is not null`,
          ),
        );
      return chunk.length - (row?.consented ?? 0);
    }),
  );
  return counts.reduce((sum, missing) => sum + missing, 0);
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

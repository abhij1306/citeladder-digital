import type { Logger } from "@citeladder/core";
import { schema, syncCrmLeads, type CrmLeadCounts, type Database } from "@citeladder/db";
import { eq } from "drizzle-orm";
import { guarded, type CrmSocialSource, type Outcome } from "./crm-social.ts";

export type CrmLeadsResult =
  { readonly kind: "not_a_lead_client" } | { readonly kind: "ran"; readonly outcome: Outcome<CrmLeadCounts> };

export async function pullCrmLeads(
  db: Database,
  input: {
    readonly clientId: string;
    readonly source: CrmSocialSource["leads"];
    readonly now: Date;
    readonly logger: Logger;
  },
): Promise<CrmLeadsResult> {
  const { clientId, source, now } = input;
  const [client] = await db
    .select({ businessModel: schema.clients.businessModel })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  if (client?.businessModel !== "lead_gen") return { kind: "not_a_lead_client" };
  const outcome = await guarded(input.logger, {
    engine: "twenty",
    work:
      source === null
        ? null
        : async () => syncCrmLeads(db, { clientId, recordSource: "twenty", now, ...(await source()) }),
  });
  return { kind: "ran", outcome };
}

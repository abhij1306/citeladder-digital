import type { LogoType } from "@citeladder/core";
import { sql } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { agencyProfile, auditLog } from "./schema.ts";

export type AgencyLogo = { readonly type: LogoType; readonly bytes: Buffer };
export type AgencyProfile = { readonly name: string; readonly contact: string; readonly logo: AgencyLogo | null };

export async function agencyDetails(db: Database): Promise<AgencyProfile | null> {
  const [row] = await db.select().from(agencyProfile).limit(1);
  if (row === undefined) return null;
  const logo = row.logo === null || row.logoType === null ? null : { type: row.logoType, bytes: row.logo };
  return { name: row.name, contact: row.contact, logo };
}

export async function saveAgency(
  db: Database,
  input: {
    readonly actor: string;
    readonly name: string;
    readonly contact: string;
    readonly logo: AgencyLogo | null | "keep";
  },
): Promise<void> {
  const { actor, name, contact, logo } = input;
  const image = logo === "keep" ? {} : { logo: logo?.bytes ?? null, logoType: logo?.type ?? null };
  await db.transaction(async (tx) => {
    await tx
      .insert(agencyProfile)
      .values({ name, contact, ...image })
      .onConflictDoUpdate({ target: agencyProfile.id, set: { name, contact, ...image, updatedAt: sql`now()` } });
    await tx.insert(auditLog).values({
      actor,
      verb: "agency.set",
      target: "agency",
      payload: { name, contact, logo: logo === "keep" ? "kept" : (logo?.type ?? "none") },
    });
  });
}

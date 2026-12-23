import { AD_PLATFORMS, clippedText, LIMITS, SOURCE_OF_PLATFORM, type AdPlatform } from "@citeladder/core";
import { eq } from "drizzle-orm";
import type { Database } from "./connection.ts";
import { directAccounts } from "./direct-settings.ts";
import { auditLog, clients, leadFormSync } from "./schema.ts";

export type LeadFormSync = Pick<typeof leadFormSync.$inferSelect, "enabledAt" | "note"> & {
  readonly readAt: Readonly<Record<AdPlatform, Date | null>>;
};
export type LeadFormSetup = {
  readonly platforms: readonly AdPlatform[];
  readonly sync: LeadFormSync | null;
};

export async function leadFormSyncOf(db: Database, clientId: string): Promise<LeadFormSync | null> {
  const [row] = await db
    .select({
      enabledAt: leadFormSync.enabledAt,
      readAt: { meta: leadFormSync.metaReadAt, google: leadFormSync.googleReadAt },
      note: leadFormSync.note,
    })
    .from(leadFormSync)
    .where(eq(leadFormSync.clientId, clientId));
  return row ?? null;
}

export async function leadFormSetup(db: Database, clientId: string): Promise<LeadFormSetup> {
  const [sync, accounts] = await Promise.all([leadFormSyncOf(db, clientId), directAccounts(db, clientId)]);
  const passed = new Set(accounts.filter((account) => account.passed).map((account) => account.source));
  return {
    platforms: AD_PLATFORMS.filter((platform) => passed.has(SOURCE_OF_PLATFORM[platform])),
    sync,
  };
}

export function setLeadFormSync(
  db: Database,
  change: { readonly clientId: string; readonly enabled: boolean; readonly actor: string; readonly now: Date },
): Promise<boolean> {
  const { clientId, enabled, actor, now } = change;
  return db.transaction(async (tx) => {
    const [client] = await tx
      .select({ businessModel: clients.businessModel })
      .from(clients)
      .where(eq(clients.id, clientId));
    if (client?.businessModel !== "lead_gen") return false;
    if (enabled) {
      await tx.insert(leadFormSync).values({ clientId, enabledBy: actor, enabledAt: now }).onConflictDoNothing();
    } else {
      await tx.delete(leadFormSync).where(eq(leadFormSync.clientId, clientId));
    }
    await tx.insert(auditLog).values({
      actor,
      verb: "lead_forms.enabled",
      target: `client:${clientId}`,
      payload: { enabled },
    });
    return true;
  });
}

export async function recordLeadFormRead(
  db: Database,
  read: {
    readonly clientId: string;
    readonly platforms: readonly AdPlatform[];
    readonly readAt: Date;
    readonly note: string | null;
  },
): Promise<void> {
  await db
    .update(leadFormSync)
    .set({
      note: read.note === null ? null : clippedText(read.note, LIMITS.errorChars),
      ...(read.platforms.includes("meta") ? { metaReadAt: read.readAt } : {}),
      ...(read.platforms.includes("google") ? { googleReadAt: read.readAt } : {}),
    })
    .where(eq(leadFormSync.clientId, read.clientId));
}

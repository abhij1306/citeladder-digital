import { randomUUID } from "node:crypto";
import {
  addDays,
  creatorScriptSchema,
  formatInr,
  LIMITS,
  scriptAdSchema,
  scriptFactsSchema,
  type CreatorScript,
  type CreatorScriptState,
  type ScriptAd,
  type ScriptFacts,
} from "@citeladder/core";
import { and, eq, sql } from "drizzle-orm";
import { draftProduct } from "./ad-drafts.ts";
import type { Database } from "./connection.ts";
import { creatorCampaigns, creatorScripts } from "./creator-schema.ts";
import { cleanObject } from "./insights.ts";
import { auditLog } from "./schema.ts";

export type ScriptScope = { readonly clientId: string; readonly campaignId: string };

export type ScriptRequest = ScriptScope & { readonly requestId: string };

export type ScriptStart =
  { readonly kind: "started"; readonly requestId: string } | { readonly kind: "busy" } | { readonly kind: "not_found" };

export type CreatorScriptRow = {
  readonly state: CreatorScriptState;
  readonly script: CreatorScript | null;
  readonly basis: ScriptFacts | null;
  readonly error: string | null;
  readonly updatedAt: Date;
};

const ownScript = (scope: ScriptScope) =>
  and(eq(creatorScripts.clientId, scope.clientId), eq(creatorScripts.campaignId, scope.campaignId));

export async function creatorScript(db: Database, scope: ScriptScope): Promise<CreatorScriptRow | null> {
  const [row] = await db.select().from(creatorScripts).where(ownScript(scope));
  return row === undefined
    ? null
    : {
        state: row.state,
        script: row.script === null ? null : creatorScriptSchema.parse(row.script),
        basis: row.basis === null ? null : scriptFactsSchema.parse(row.basis),
        error: row.error,
        updatedAt: row.updatedAt,
      };
}

export function startCreatorScript(
  db: Database,
  input: ScriptScope & { readonly actor: { readonly email: string } },
): Promise<ScriptStart> {
  return db.transaction(async (tx) => {
    const [campaign] = await tx
      .select({ id: creatorCampaigns.id })
      .from(creatorCampaigns)
      .where(and(eq(creatorCampaigns.clientId, input.clientId), eq(creatorCampaigns.id, input.campaignId)));
    if (campaign === undefined) return { kind: "not_found" };
    const requestId = randomUUID();
    const rows = await tx
      .insert(creatorScripts)
      .values({ clientId: input.clientId, campaignId: input.campaignId, requestId, state: "writing" })
      .onConflictDoUpdate({
        target: [creatorScripts.clientId, creatorScripts.campaignId],
        set: { requestId, state: "writing", error: null, updatedAt: sql`now()` },
        setWhere: sql`${creatorScripts.state} <> 'writing' or ${creatorScripts.updatedAt} < now() - make_interval(secs => ${LIMITS.adCopyStaleSeconds})`,
      })
      .returning({ id: creatorScripts.campaignId });
    if (rows.length === 0) return { kind: "busy" };
    await tx.insert(auditLog).values({
      actor: input.actor.email,
      verb: "creator_script.request",
      target: `creator_campaign:${input.clientId}:${input.campaignId}`,
    });
    return { kind: "started", requestId };
  });
}

async function mostClickedAds(db: Database, clientId: string, today: string): Promise<readonly ScriptAd[]> {
  const rows = await db.execute(sql`
    select c.name, c.format, round(100.0 * sum(d.clicks) / sum(d.impressions), 2)::float8 as click_rate_percent
    from ${cleanObject(clientId, "creative_daily")} d
    join ${cleanObject(clientId, "creatives")} c on c.platform = d.platform and c.creative_id = d.creative_id
    where c.platform = 'meta' and d.date >= ${addDays(today, -LIMITS.creatorScriptAdDays)}::date
    group by c.platform, c.creative_id, c.name, c.format
    having sum(d.impressions) >= ${LIMITS.creatorScriptAdImpressionsMin}
    order by click_rate_percent desc, c.name
    limit ${LIMITS.creatorScriptAds}`);
  return rows.map((row) => scriptAdSchema.parse(row));
}

export async function creatorScriptFacts(
  db: Database,
  input: ScriptScope & { readonly today: string },
): Promise<ScriptFacts | null> {
  const [campaign] = await db
    .select({ kind: creatorCampaigns.kind, brief: creatorCampaigns.brief, productId: creatorCampaigns.productId })
    .from(creatorCampaigns)
    .where(and(eq(creatorCampaigns.clientId, input.clientId), eq(creatorCampaigns.id, input.campaignId)));
  if (campaign === undefined) return null;
  const { productId } = campaign;
  const [product, ads] = await Promise.all([
    productId === null ? null : draftProduct(db, { clientId: input.clientId, productId }),
    mostClickedAds(db, input.clientId, input.today),
  ]);
  return {
    kind: campaign.kind,
    brief: campaign.brief,
    product:
      product === null
        ? null
        : { title: product.title, price: product.mrpPaise === null ? null : formatInr(product.mrpPaise) },
    ads: [...ads],
  };
}

const beingWritten = (request: ScriptRequest) =>
  and(ownScript(request), eq(creatorScripts.requestId, request.requestId), eq(creatorScripts.state, "writing"));

export async function saveCreatorScript(
  db: Database,
  input: ScriptRequest & { readonly script: CreatorScript; readonly basis: ScriptFacts },
): Promise<void> {
  await db
    .update(creatorScripts)
    .set({
      state: "ready",
      script: creatorScriptSchema.parse(input.script),
      basis: input.basis,
      error: null,
      updatedAt: sql`now()`,
    })
    .where(beingWritten(input));
}

export async function failCreatorScript(
  db: Database,
  input: ScriptRequest & { readonly reason: string },
): Promise<void> {
  await db
    .update(creatorScripts)
    .set({ state: "failed", error: input.reason, updatedAt: sql`now()` })
    .where(beingWritten(input));
}

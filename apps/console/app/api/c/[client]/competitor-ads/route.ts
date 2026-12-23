import { randomUUID } from "node:crypto";
import { competitorAssetKey } from "@citeladder/adapters/asset-store";
import { manualSource } from "@citeladder/adapters/competitor-ads";
import { ASSET_TYPES, LIMITS, type AssetContentType } from "@citeladder/core";
import {
  captureCompetitorAd,
  CompetitorAdDateError,
  CompetitorAdExistsError,
  CompetitorNotFoundError,
  schema,
  type Database,
} from "@citeladder/db";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { agentQueue, queueAdTagging } from "@/lib/agent-queue";
import { problem, readForm } from "@/lib/api";
import { assetStore } from "@/lib/assets";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

const FORM_OVERHEAD_BYTES = 65_536;

const TEXT_FIELDS = ["competitorId", "adUrl", "platform", "format", "startDate", "copyText", "landingUrl"] as const;

function textOf(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

type StoredUpload = { readonly kind: "file"; readonly body: Uint8Array; readonly contentType: AssetContentType };

type Upload = { readonly kind: "none" } | StoredUpload | { readonly kind: "invalid" };

async function uploadOf(form: FormData): Promise<Upload> {
  const file = form.get("asset");
  if (!(file instanceof File) || file.size === 0) return { kind: "none" };
  const type = ASSET_TYPES.find((candidate) => candidate.contentType === file.type);
  if (type === undefined || file.size > LIMITS.competitorAdAssetBytes) return { kind: "invalid" };
  return { kind: "file", body: new Uint8Array(await file.arrayBuffer()), contentType: type.contentType };
}

function refusal(error: unknown) {
  if (error instanceof CompetitorNotFoundError) return problem("invalid", ["competitorId"]);
  if (error instanceof CompetitorAdDateError) return problem("invalid", ["startDate"]);
  if (error instanceof CompetitorAdExistsError) return problem("conflict", ["adUrl"]);
  throw error;
}

async function storeAsset(
  db: Database,
  ad: { readonly id: string; readonly key: string; readonly upload: StoredUpload },
) {
  try {
    await assetStore().put(ad.key, { body: ad.upload.body, contentType: ad.upload.contentType });
    return "saved";
  } catch {
    await db.update(schema.competitorAds).set({ assetRef: null }).where(eq(schema.competitorAds.id, ad.id));
    return "failed";
  }
}

async function queueTagging(ad: { readonly clientId: string; readonly adId: string }) {
  const queue = agentQueue(process.env);
  return queue === undefined ? "unavailable" : queueAdTagging(queue, ad);
}

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/competitor-ads">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const form = await readForm(request, LIMITS.competitorAdAssetBytes + FORM_OVERHEAD_BYTES);
  if (form.kind === "denied") return form.response;
  const parsed = manualSource.parse(Object.fromEntries(TEXT_FIELDS.map((name) => [name, textOf(form.data, name)])));
  const upload = await uploadOf(form.data);
  const fields = [...(parsed.kind === "invalid" ? parsed.fields : []), ...(upload.kind === "invalid" ? ["asset"] : [])];
  if (parsed.kind === "invalid" || upload.kind === "invalid") return problem("invalid", fields);
  const { db, client, user } = scoped.scope;
  const id = randomUUID();
  const assetRef =
    upload.kind === "file"
      ? competitorAssetKey({ clientId: client.id, adId: id, contentType: upload.contentType })
      : null;
  try {
    await captureCompetitorAd(db, {
      id,
      clientId: client.id,
      capture: parsed.capture,
      assetRef,
      userId: user.id,
      at: new Date(),
    });
  } catch (error) {
    return refusal(error);
  }
  const asset =
    upload.kind === "file" && assetRef !== null ? await storeAsset(db, { id, key: assetRef, upload }) : "none";
  const tagging = parsed.capture.copyText === null ? "no_copy" : await queueTagging({ clientId: client.id, adId: id });
  await audit(db, {
    actor: user.email,
    verb: "competitor_ad.capture",
    target: `competitor_ad:${id}`,
    payload: { clientId: client.id, tagging, asset },
  });
  return NextResponse.json({ id, tagging, asset }, { status: 201 });
}

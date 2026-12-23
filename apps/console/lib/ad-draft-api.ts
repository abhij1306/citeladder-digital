import { adAssetRef, adDraftById, type AdDraftDetail } from "@citeladder/db";
import type { NextResponse } from "next/server";
import { z } from "zod";
import { problem, type Problem } from "./api";
import { assetResponse } from "./assets";
import { clientRequest, type ClientScope } from "./insight-api";

export type DraftScope = ClientScope & { readonly draft: AdDraftDetail };

type Scoped =
  | { readonly kind: "allowed"; readonly scope: DraftScope }
  | { readonly kind: "denied"; readonly response: NextResponse<Problem> };

export async function draftRequest(params: { readonly client: string; readonly id: string }): Promise<Scoped> {
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped;
  const id = z.uuid().safeParse(params.id);
  if (!id.success) return { kind: "denied", response: problem("not_found") };
  const draft = await adDraftById(scoped.scope.db, { clientId: scoped.scope.client.id, draftId: id.data });
  if (draft === null) return { kind: "denied", response: problem("not_found") };
  if (draft.status !== "draft") return { kind: "denied", response: problem("conflict") };
  return { kind: "allowed", scope: { ...scoped.scope, draft } };
}

type AssetParams = { readonly client: string; readonly id: string; readonly asset: string };

export async function serveDraftAsset(params: AssetParams, part: "file" | "cover"): Promise<Response> {
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const assetId = z.uuid().safeParse(params.asset);
  const draftId = z.uuid().safeParse(params.id);
  if (!assetId.success || !draftId.success) return problem("not_found");
  const scope = { clientId: scoped.scope.client.id, draftId: draftId.data, assetId: assetId.data };
  return (await assetResponse(await adAssetRef(scoped.scope.db, { ...scope, part }))) ?? problem("not_found");
}

export function actorOf(scope: ClientScope) {
  return { id: scope.user.id, email: scope.user.email };
}

export const COPY_WAIT_MS = 20_000;
export const AD_SETS_WAIT_MS = 30_000;
export const GENERATE_WAIT_MS = 25_000;

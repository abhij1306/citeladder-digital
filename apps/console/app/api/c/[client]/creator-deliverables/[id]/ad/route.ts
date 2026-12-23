import { randomUUID } from "node:crypto";
import { adAssetKey } from "@citeladder/adapters/asset-store";
import { assetContentType } from "@citeladder/core";
import { adDraftById, deliverableForAds, draftAssetRoom, insertAdAssets } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { assetKind } from "@/lib/ad-drafts";
import { problem } from "@/lib/api";
import { assetStore } from "@/lib/assets";
import { creatorWrite, refused } from "@/lib/creator-api";

const FULL = "This ad draft holds the most visuals it can. Choose another one.";

const useSchema = z.object({ draft_id: z.uuid() }).strict();

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creator-deliverables/[id]/ad">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: useSchema },
    async ({ db, scope }, deliverableId, body) => {
      const draftScope = { clientId: scope.clientId, draftId: body.draft_id };
      const [content, draft] = await Promise.all([
        deliverableForAds(db, { clientId: scope.clientId, deliverableId }),
        adDraftById(db, draftScope),
      ]);
      if (content.kind === "not_found" || draft === null) return problem("not_found");
      if (content.kind === "refused") return refused(content.reason);
      if (draft.status !== "draft") return refused("This ad draft was already sent for approval. Choose another one.");
      if ((await draftAssetRoom(db, draftScope)) < 1) return refused(FULL);
      const file = await assetStore().get(content.assetRef);
      const contentType = assetContentType(content.assetRef);
      if (file === null || contentType === null) return refused("The file is missing. Upload it again.");
      const id = randomUUID();
      const storageRef = adAssetKey({ clientId: scope.clientId, assetId: id, contentType });
      await assetStore().put(storageRef, { body: file.body, contentType });
      const saved = await insertAdAssets(db, {
        ...draftScope,
        actor: scope.actor,
        assets: [{ origin: "upload", id, kind: assetKind(contentType), storageRef, fileName: null, coverRef: null }],
        deliverableId,
      });
      return saved === "saved" ? NextResponse.json({ id: body.draft_id }, { status: 201 }) : refused(FULL);
    },
  );
}

import { removeAdItem } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";

const removeSchema = z.object({ remove: z.literal(true) }).strict();

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/items/[item]">) {
  const params = await context.params;
  const scoped = await draftRequest(params);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, removeSchema);
  if (body.kind === "denied") return body.response;
  const itemId = z.uuid().safeParse(params.item);
  if (!itemId.success) return problem("not_found");
  const { db, client, draft } = scoped.scope;
  const outcome = await removeAdItem(db, {
    clientId: client.id,
    draftId: draft.id,
    itemId: itemId.data,
    actor: actorOf(scoped.scope),
  });
  switch (outcome) {
    case "removed":
      return NextResponse.json({ outcome });
    case "not_found":
      return problem("not_found");
    case "sent_before":
      return problem("conflict");
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

import { submitAdDraft } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem } from "@/lib/api";
import { refused } from "@/lib/creator-api";
import { actorOf, draftRequest } from "@/lib/ad-draft-api";

export async function POST(_request: Request, context: RouteContext<"/api/c/[client]/ad-drafts/[id]/submit">) {
  const scoped = await draftRequest(await context.params);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client, draft } = scoped.scope;
  const result = await submitAdDraft(db, { clientId: client.id, draftId: draft.id, actor: actorOf(scoped.scope) });
  switch (result.kind) {
    case "submitted":
      return NextResponse.json({ action_id: result.actionId }, { status: 201 });
    case "not_found":
      return problem("conflict");
    case "no_rights":
      return refused(result.reason);
    case "empty":
    case "ad_set_full":
    case "unlaunchable":
      return problem("invalid", ["items"]);
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

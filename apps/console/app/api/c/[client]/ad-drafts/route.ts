import { actionDetail, createAdDraft } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { actorOf } from "@/lib/ad-draft-api";
import { newDraftSchema } from "@/lib/ad-drafts";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/ad-drafts">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newDraftSchema);
  if (body.kind === "denied") return body.response;
  const { db, client } = scoped.scope;
  const input = body.data;
  if (input.brief_action_id !== null) {
    const action = await actionDetail(db, { clientId: client.id, actionId: input.brief_action_id });
    if (action?.proposal.type !== "creative_brief") return problem("invalid", ["brief_action_id"]);
  }
  const id = await createAdDraft(db, {
    clientId: client.id,
    actor: actorOf(scoped.scope),
    draft: {
      brief: { text: input.brief, product_id: input.product_id },
      briefActionId: input.brief_action_id,
      campaignRef: input.campaign_ref,
      adSetRef: `meta:${input.ad_set_id}`,
      placement: input.placement,
    },
  });
  return NextResponse.json({ id }, { status: 201 });
}

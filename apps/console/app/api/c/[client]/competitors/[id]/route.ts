import { competitorProfileSchema } from "@citeladder/core";
import { updateCompetitor } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/competitors/[id]">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const competitorId = z.uuid().safeParse(params.id);
  if (!competitorId.success) return problem("not_found");
  const body = await readJson(request, competitorProfileSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const saved = await updateCompetitor(db, {
    clientId: client.id,
    competitorId: competitorId.data,
    profile: body.data,
  });
  if (saved === "not_found") return problem("not_found");
  if (saved === "name_taken") return problem("conflict", ["name"]);
  await audit(db, {
    actor: user.email,
    verb: "competitor.update",
    target: `competitor:${competitorId.data}`,
    payload: { clientId: client.id, ...body.data },
  });
  return NextResponse.json({ id: competitorId.data });
}

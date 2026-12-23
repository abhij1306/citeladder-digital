import { planChangeSchema } from "@citeladder/core";
import { changePlanItem } from "@citeladder/db";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { metricRefusal, planResponse } from "@/lib/plan-api";

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/plan/[item]">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const itemId = z.uuid().safeParse(params.item);
  if (!itemId.success) return problem("not_found");
  const body = await readJson(request, planChangeSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const change = body.data;
  const refused = change.kind === "remove" ? null : metricRefusal(change.metric, client.businessModel);
  if (refused !== null) return refused;
  return planResponse(await changePlanItem(db, { clientId: client.id, actor: user, itemId: itemId.data, change }));
}

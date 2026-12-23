import { newPlanItemSchema } from "@citeladder/core";
import { addPlanItem } from "@citeladder/db";
import { readJson } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { metricRefusal, planResponse } from "@/lib/plan-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/plan">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newPlanItemSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const refused = metricRefusal(body.data.metric, client.businessModel);
  if (refused !== null) return refused;
  return planResponse(await addPlanItem(db, { clientId: client.id, actor: user, item: body.data }));
}

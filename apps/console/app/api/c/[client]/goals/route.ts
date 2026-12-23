import { GOAL_METRICS_BY_MODEL, goalChangeSchema, goalMetricSchema, localDate } from "@citeladder/core";
import { saveGoals } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { goalMonthAllowed } from "@/lib/goals";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/goals">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, goalChangeSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  if (!goalMonthAllowed(body.data.month, localDate(new Date(), client.timeZone))) return problem("invalid", ["month"]);
  const allowed = GOAL_METRICS_BY_MODEL[client.businessModel];
  const refused = Object.keys(body.data.targets).filter((metric) => !allowed.includes(goalMetricSchema.parse(metric)));
  if (refused.length > 0) return problem("invalid", refused);
  await saveGoals(db, { clientId: client.id, user, change: body.data });
  return NextResponse.json({ month: body.data.month });
}

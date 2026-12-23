import { ALERT_RULES, alertRuleChangeSchema } from "@citeladder/core";
import { setAlertRule } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { routeClient } from "@/lib/settings-api";

const ruleSchema = z.enum(ALERT_RULES);

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/alert-rules/[rule]">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const rule = ruleSchema.safeParse(params.rule);
  const client = rule.success ? await routeClient(params.client) : undefined;
  if (client === undefined || !rule.success) return problem("not_found");
  const body = await readJson(request, alertRuleChangeSchema(rule.data));
  if (body.kind === "denied") return body.response;
  await setAlertRule(database(), { clientId: client.id, rule: rule.data, ...body.data });
  await audit(database(), {
    actor: auth.user.email,
    verb: "alert_rule.change",
    target: `alert_rule:${client.id}:${rule.data}`,
    payload: body.data,
  });
  return NextResponse.json(body.data);
}

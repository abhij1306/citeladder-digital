import { CHECK_KEYS } from "@citeladder/core";
import { setCheckEnabled } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { checkChangeSchema } from "@/lib/settings";
import { routeClient } from "@/lib/settings-api";

const checkKeySchema = z.enum(CHECK_KEYS);

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/checks/[check]">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const params = await context.params;
  const checkKey = checkKeySchema.safeParse(params.check);
  const client = checkKey.success ? await routeClient(params.client) : undefined;
  if (client === undefined || !checkKey.success) return problem("not_found");
  const body = await readJson(request, checkChangeSchema);
  if (body.kind === "denied") return body.response;
  const change = { clientId: client.id, checkKey: checkKey.data, enabled: body.data.enabled };
  if (!(await setCheckEnabled(database(), change))) return problem("not_found");
  await audit(database(), {
    actor: auth.user.email,
    verb: "check.enabled",
    target: `check:${client.id}:${checkKey.data}`,
    payload: { enabled: change.enabled },
  });
  return NextResponse.json({ enabled: change.enabled });
}

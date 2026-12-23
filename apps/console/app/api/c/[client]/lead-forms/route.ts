import { setLeadFormSync } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { adminScope } from "@/lib/source-api";

const changeSchema = z.object({ enabled: z.boolean() });

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/lead-forms">) {
  const scoped = await adminScope((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, changeSchema);
  if (body.kind === "denied") return body.response;
  const change = { clientId: scoped.client.id, enabled: body.data.enabled, actor: scoped.actor, now: new Date() };
  if (!(await setLeadFormSync(database(), change))) return problem("not_found");
  return NextResponse.json({ enabled: change.enabled });
}

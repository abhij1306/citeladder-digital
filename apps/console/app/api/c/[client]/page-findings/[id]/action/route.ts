import { sendPageFix } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/page-findings/[id]/action">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const findingId = z.uuid().safeParse(params.id);
  if (!findingId.success) return problem("not_found");
  const body = await readJson(request, z.object({}).strict());
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const result = await sendPageFix(db, {
    clientId: client.id,
    findingId: findingId.data,
    actor: { id: user.id, email: user.email },
  });
  if (result.kind === "not_found") return problem("not_found");
  return NextResponse.json({ id: result.actionId }, { status: result.kind === "sent" ? 201 : 200 });
}

import { removeDirectSource } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";
import { adminScope, routeSource } from "@/lib/source-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/sources/[source]/disconnect">) {
  const params = await context.params;
  const scoped = await adminScope(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.strictObject({}));
  if (body.kind === "denied") return body.response;
  const source = routeSource(params.source);
  if (source === null) return problem("not_found");
  const removed = await removeDirectSource(database(), { clientId: scoped.client.id, source, actor: scoped.actor });
  return removed ? NextResponse.json({ disconnected: true }) : problem("not_found");
}

import { directSource } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { database } from "@/lib/db";
import { adminScope, routeSource, testAndRead } from "@/lib/source-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/sources/[source]/test">) {
  const params = await context.params;
  const scoped = await adminScope(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, z.strictObject({}));
  if (body.kind === "denied") return body.response;
  const source = routeSource(params.source);
  const clientId = scoped.client.id;
  if (source === null || (await directSource(database(), { clientId, source })) === null) return problem("not_found");
  await audit(database(), {
    actor: scoped.actor,
    verb: "connection.test",
    target: `connection:${clientId}:${source}`,
    payload: {},
  });
  return NextResponse.json(await testAndRead(clientId, source));
}

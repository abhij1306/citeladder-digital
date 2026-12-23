import { newClientSiteSchema } from "@citeladder/core";
import { addClientSite, removeClientSite } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

type Context = RouteContext<"/api/c/[client]/sites">;

async function siteRequest(request: Request, context: Context) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped;
  const body = await readJson(request, newClientSiteSchema);
  if (body.kind === "denied") return body;
  return { kind: "allowed", scope: scoped.scope, host: body.data.host } as const;
}

export async function POST(request: Request, context: Context) {
  const allowed = await siteRequest(request, context);
  if (allowed.kind === "denied") return allowed.response;
  const { scope, host } = allowed;
  const result = await addClientSite(scope.db, { clientId: scope.client.id, host });
  if (result === "added") {
    await audit(scope.db, {
      actor: scope.user.email,
      verb: "client_site.add",
      target: `client:${scope.client.id}`,
      payload: { host },
    });
  }
  return NextResponse.json({ result });
}

export async function DELETE(request: Request, context: Context) {
  const allowed = await siteRequest(request, context);
  if (allowed.kind === "denied") return allowed.response;
  const { scope, host } = allowed;
  if (!(await removeClientSite(scope.db, { clientId: scope.client.id, host }))) return problem("not_found");
  await audit(scope.db, {
    actor: scope.user.email,
    verb: "client_site.remove",
    target: `client:${scope.client.id}`,
    payload: { host },
  });
  return NextResponse.json({ result: "removed" });
}

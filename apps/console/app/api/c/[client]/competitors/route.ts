import { competitorProfileSchema } from "@citeladder/core";
import { addCompetitor } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/competitors">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, competitorProfileSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const id = await addCompetitor(db, { clientId: client.id, profile: body.data });
  if (id === null) return problem("conflict", ["name"]);
  await audit(db, {
    actor: user.email,
    verb: "competitor.create",
    target: `competitor:${id}`,
    payload: { clientId: client.id, ...body.data },
  });
  return NextResponse.json({ id }, { status: 201 });
}

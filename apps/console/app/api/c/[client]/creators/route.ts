import { newCreatorSchema } from "@citeladder/core";
import { createCreator } from "@citeladder/db";
import { readJson } from "@/lib/api";
import { savedResponse, writeScope } from "@/lib/creator-api";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creators">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newCreatorSchema);
  if (body.kind === "denied") return body.response;
  const { db, scope } = writeScope(scoped.scope);
  return savedResponse(await createCreator(db, { ...scope, creator: body.data }), { duplicate: "handle" });
}

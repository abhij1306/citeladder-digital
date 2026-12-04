import { clientSlugSchema } from "@citeladder/core";
import { UnknownClientError, archiveClient } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem, readJson } from "@/lib/api";
import { database } from "@/lib/db";

const clientChangeSchema = z.object({ active: z.literal(false) });

export async function PATCH(request: Request, context: RouteContext<"/api/admin/clients/[id]">) {
  const auth = await authorize("admin");
  if (auth.kind === "denied") return auth.response;
  const slug = clientSlugSchema.safeParse((await context.params).id);
  if (!slug.success) return problem("not_found");
  const body = await readJson(request, clientChangeSchema);
  if (body.kind === "denied") return body.response;
  try {
    await archiveClient(database(), { slug: slug.data, actor: auth.user.email });
  } catch (error) {
    if (error instanceof UnknownClientError) return problem("not_found");
    throw error;
  }
  return NextResponse.json({ id: slug.data, active: false });
}

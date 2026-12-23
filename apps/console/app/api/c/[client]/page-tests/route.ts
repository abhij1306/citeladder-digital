import { newPageTestSchema } from "@citeladder/core";
import { createPageTest } from "@citeladder/db";
import { NextResponse } from "next/server";
import { readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/page-tests">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const body = await readJson(request, newPageTestSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  const id = await createPageTest(db, { clientId: client.id, userId: user.id, test: body.data });
  await audit(db, {
    actor: user.email,
    verb: "page_test.create",
    target: `page_test:${id}`,
    payload: { clientId: client.id, page: body.data.page, design: body.data.design },
  });
  return NextResponse.json({ id }, { status: 201 });
}

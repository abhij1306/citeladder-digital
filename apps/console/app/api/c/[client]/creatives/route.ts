import { creativesData } from "@citeladder/db";
import { NextResponse } from "next/server";
import { clientRequest } from "@/lib/insight-api";

export async function GET(_request: Request, context: RouteContext<"/api/c/[client]/creatives">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client } = scoped.scope;
  return NextResponse.json({ data: await creativesData(db, client.id) });
}

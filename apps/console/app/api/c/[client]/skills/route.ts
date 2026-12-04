import { skillBoard } from "@citeladder/db";
import { NextResponse } from "next/server";
import { clientRequest } from "@/lib/insight-api";
import { boardJson, inrPerUsd } from "@/lib/skills";

export async function GET(_request: Request, context: RouteContext<"/api/c/[client]/skills">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const { db, client } = scoped.scope;
  const board = await skillBoard(db, {
    clientId: client.id,
    timeZone: client.timeZone,
    now: new Date(),
    inrPerUsd: inrPerUsd(),
  });
  return NextResponse.json(boardJson(board));
}

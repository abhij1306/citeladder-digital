import { activeClientById, skillRunDetail } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { authorize, problem } from "@/lib/api";
import { database } from "@/lib/db";

export async function GET(_request: Request, context: RouteContext<"/api/skill-runs/[id]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const id = z.uuid().safeParse((await context.params).id);
  if (!id.success) return problem("not_found");
  const db = database();
  const run = await skillRunDetail(db, id.data);
  if (run === null || (await activeClientById(db, run.clientId)) === undefined) return problem("not_found");
  return NextResponse.json({ run });
}

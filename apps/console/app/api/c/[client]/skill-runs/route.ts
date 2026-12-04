import { skillRunHistory } from "@citeladder/db";
import { NextResponse } from "next/server";
import { problem } from "@/lib/api";
import { clientRequest } from "@/lib/insight-api";
import { historyQuerySchema } from "@/lib/skills";

export async function GET(request: Request, context: RouteContext<"/api/c/[client]/skill-runs">) {
  const scoped = await clientRequest((await context.params).client);
  if (scoped.kind === "denied") return scoped.response;
  const params = new URL(request.url).searchParams;
  const query = historyQuerySchema.safeParse({
    skill: params.get("skill") ?? undefined,
    page: params.get("page") ?? undefined,
  });
  if (!query.success) return problem("invalid", ["skill", "page"]);
  const history = await skillRunHistory(scoped.scope.db, {
    clientId: scoped.scope.client.id,
    skillKey: query.data.skill,
    page: query.data.page,
  });
  return NextResponse.json({ page: query.data.page, runs: history.runs, has_more: history.hasMore });
}

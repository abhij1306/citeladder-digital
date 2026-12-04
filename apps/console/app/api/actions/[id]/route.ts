import { actionDetail } from "@citeladder/db";
import { NextResponse } from "next/server";
import { actionScope } from "@/lib/action-api";
import { authorize, problem } from "@/lib/api";

export async function GET(_request: Request, context: RouteContext<"/api/actions/[id]">) {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const scope = await actionScope((await context.params).id);
  const detail =
    scope === null ? null : await actionDetail(scope.db, { clientId: scope.client.id, actionId: scope.actionId });
  if (detail === null) return problem("not_found");
  return NextResponse.json({ data: { ...detail, campaigns: Object.fromEntries(detail.campaigns) } });
}

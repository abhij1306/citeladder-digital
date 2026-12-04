import { revenueTruthData } from "@citeladder/db";
import { insightResponse } from "@/lib/insight-api";

export async function GET(request: Request, context: RouteContext<"/api/c/[client]/revenue">) {
  const { client } = await context.params;
  return insightResponse(request, client, ({ db, client: scope, months }) =>
    revenueTruthData(db, { clientId: scope.id, timeZone: scope.timeZone, period: months.period }),
  );
}

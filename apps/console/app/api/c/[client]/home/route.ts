import { homeData } from "@citeladder/db";
import { insightResponse } from "@/lib/insight-api";

export async function GET(request: Request, context: RouteContext<"/api/c/[client]/home">) {
  const { client } = await context.params;
  return insightResponse(request, client, ({ db, client: scope, months }) =>
    homeData(db, { clientId: scope.id, timeZone: scope.timeZone, period: months.period, previous: months.previous }),
  );
}

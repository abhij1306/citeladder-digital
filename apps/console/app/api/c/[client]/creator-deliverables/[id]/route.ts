import { deliverableChangeSchema } from "@citeladder/core";
import { changeDeliverable } from "@citeladder/db";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creator-deliverables/[id]">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: deliverableChangeSchema },
    async ({ db, scope }, deliverableId, change) =>
      savedResponse(await changeDeliverable(db, { ...scope, deliverableId, change }), { missing: "conflict" }),
  );
}

import { newDeliverableSchema } from "@citeladder/core";
import { addDeliverable } from "@citeladder/db";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function POST(
  request: Request,
  context: RouteContext<"/api/c/[client]/creator-bookings/[id]/deliverables">,
) {
  return creatorWrite(
    request,
    { params: await context.params, schema: newDeliverableSchema },
    async ({ db, scope }, bookingId, deliverable) =>
      savedResponse(await addDeliverable(db, { ...scope, bookingId, deliverable })),
  );
}

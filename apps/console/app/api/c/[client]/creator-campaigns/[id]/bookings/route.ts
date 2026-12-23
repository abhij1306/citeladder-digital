import { bookingRequestSchema } from "@citeladder/core";
import { bookCreator } from "@citeladder/db";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creator-campaigns/[id]/bookings">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: bookingRequestSchema },
    async ({ db, scope }, campaignId, { creator_id: creatorId, ...terms }) =>
      savedResponse(await bookCreator(db, { ...scope, campaignId, creatorId, terms }), {
        duplicate: terms.coupon_code === null ? "creator_id" : "coupon_code",
      }),
  );
}

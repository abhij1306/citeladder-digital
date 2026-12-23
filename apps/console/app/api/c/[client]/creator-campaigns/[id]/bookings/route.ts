import { bookingRequestSchema } from "@citeladder/core";
import { bookCreator } from "@citeladder/db";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/creator-campaigns/[id]/bookings">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: bookingRequestSchema },
    async ({ db, scope }, campaignId, { creator_id: creatorId, ...terms }) => {
      const saved = await bookCreator(db, { ...scope, campaignId, creatorId, terms });
      const sameCode = saved.kind === "duplicate" && saved.constraint === "creator_bookings_coupon";
      return savedResponse(saved, { duplicate: sameCode ? "coupon_code" : "creator_id" });
    },
  );
}

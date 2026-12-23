import { bookingTermsSchema } from "@citeladder/core";
import { changeBooking } from "@citeladder/db";
import { creatorWrite, savedResponse } from "@/lib/creator-api";

export async function PATCH(request: Request, context: RouteContext<"/api/c/[client]/creator-bookings/[id]">) {
  return creatorWrite(
    request,
    { params: await context.params, schema: bookingTermsSchema },
    async ({ db, scope }, bookingId, terms) =>
      savedResponse(await changeBooking(db, { ...scope, bookingId, terms }), { duplicate: "coupon_code" }),
  );
}

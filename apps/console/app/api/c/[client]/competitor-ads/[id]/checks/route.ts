import { pgErrorCode, recordCompetitorAdCheck } from "@citeladder/db";
import { NextResponse } from "next/server";
import { z } from "zod";
import { problem, readJson } from "@/lib/api";
import { audit } from "@/lib/audit";
import { clientRequest } from "@/lib/insight-api";

const FOREIGN_KEY_VIOLATION = "23503";
const recheckSchema = z.object({ status: z.enum(["running", "stopped"]) }).strict();

export async function POST(request: Request, context: RouteContext<"/api/c/[client]/competitor-ads/[id]/checks">) {
  const params = await context.params;
  const scoped = await clientRequest(params.client);
  if (scoped.kind === "denied") return scoped.response;
  const adId = z.uuid().safeParse(params.id);
  if (!adId.success) return problem("not_found");
  const body = await readJson(request, recheckSchema);
  if (body.kind === "denied") return body.response;
  const { db, client, user } = scoped.scope;
  try {
    await recordCompetitorAdCheck(db, {
      clientId: client.id,
      adId: adId.data,
      status: body.data.status,
      at: new Date(),
      by: { source: "manual", userId: user.id },
    });
  } catch (error) {
    if (pgErrorCode(error) === FOREIGN_KEY_VIOLATION) return problem("not_found");
    throw error;
  }
  await audit(db, {
    actor: user.email,
    verb: "competitor_ad.check",
    target: `competitor_ad:${adId.data}`,
    payload: { clientId: client.id, status: body.data.status },
  });
  return NextResponse.json({ status: body.data.status });
}

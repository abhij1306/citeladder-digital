import { clientSlugSchema, localDate } from "@citeladder/core";
import { activeClientById, type Database } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, type Problem } from "./api";
import { database } from "./db";
import { insightWindow, periodQuerySchema, type InsightWindow } from "./insights";

export type InsightScope = {
  readonly db: Database;
  readonly client: { readonly id: string; readonly timeZone: string };
  readonly months: InsightWindow;
};

export async function insightResponse<T>(
  request: Request,
  slug: string,
  read: (scope: InsightScope) => Promise<T>,
): Promise<
  NextResponse<Problem | { readonly period: { readonly from: string; readonly to: string }; readonly data: T }>
> {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth.response;
  const client = clientSlugSchema.safeParse(slug);
  if (!client.success) return problem("not_found");
  const query = periodQuerySchema.safeParse({
    period: new URL(request.url).searchParams.get("period") ?? undefined,
  });
  if (!query.success) return problem("invalid", ["period"]);
  const db = database();
  const row = await activeClientById(db, client.data);
  if (row === undefined) return problem("not_found");
  const months = insightWindow(query.data.period, {
    today: localDate(new Date(), row.timezone),
    timeZone: row.timezone,
  });
  if (query.data.period !== undefined && months.period.from !== `${query.data.period}-01`) {
    return problem("invalid", ["period"]);
  }
  const data = await read({ db, client: { id: row.id, timeZone: row.timezone }, months });
  return NextResponse.json({ period: { from: months.period.from, to: months.period.to }, data });
}

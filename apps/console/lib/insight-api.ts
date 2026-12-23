import { clientSlugSchema, localDate, type BusinessModel } from "@citeladder/core";
import { activeClientById, type Database, type UserRow } from "@citeladder/db";
import { NextResponse } from "next/server";
import { authorize, problem, type Problem } from "./api";
import { database } from "./db";
import { insightWindow, periodQuerySchema, type InsightWindow } from "./insights";

export type ClientScope = {
  readonly db: Database;
  readonly user: UserRow;
  readonly client: {
    readonly id: string;
    readonly name: string;
    readonly timeZone: string;
    readonly businessModel: BusinessModel;
  };
};

export type InsightScope = ClientScope & { readonly months: InsightWindow };

type Scoped =
  | { readonly kind: "allowed"; readonly scope: ClientScope }
  | { readonly kind: "denied"; readonly response: NextResponse<Problem> };

export async function clientRequest(slug: string): Promise<Scoped> {
  const auth = await authorize("marketer");
  if (auth.kind === "denied") return auth;
  const client = clientSlugSchema.safeParse(slug);
  if (!client.success) return { kind: "denied", response: problem("not_found") };
  const db = database();
  const row = await activeClientById(db, client.data);
  if (row === undefined) return { kind: "denied", response: problem("not_found") };
  return {
    kind: "allowed",
    scope: {
      db,
      user: auth.user,
      client: { id: row.id, name: row.name, timeZone: row.timezone, businessModel: row.businessModel },
    },
  };
}

export async function insightResponse<T>(
  request: Request,
  slug: string,
  read: (scope: InsightScope) => Promise<T>,
): Promise<
  NextResponse<Problem | { readonly period: { readonly from: string; readonly to: string }; readonly data: T }>
> {
  const query = periodQuerySchema.safeParse({
    period: new URL(request.url).searchParams.get("period") ?? undefined,
  });
  const scoped = await clientRequest(slug);
  if (scoped.kind === "denied") return scoped.response;
  if (!query.success) return problem("invalid", ["period"]);
  const { client } = scoped.scope;
  const months = insightWindow(query.data.period, {
    today: localDate(new Date(), client.timeZone),
    timeZone: client.timeZone,
  });
  if (query.data.period !== undefined && months.param !== query.data.period) {
    return problem("invalid", ["period"]);
  }
  const data = await read({ ...scoped.scope, months });
  return NextResponse.json({ period: { from: months.period.from, to: months.period.to }, data });
}

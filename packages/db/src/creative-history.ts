import {
  addDays,
  adTraits,
  LIMITS,
  localDate,
  type BusinessModel,
  type PastAd,
  type ResultKind,
} from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "./connection.ts";
import { cleanObject } from "./insights.ts";

const pastAdSchema = z
  .object({
    campaign: z.string(),
    spend_paise: z.coerce.number(),
    results: z.coerce.number(),
    format: z.string(),
    title: z.string().nullable(),
    body: z.string().nullable(),
  })
  .transform((row) => ({
    campaign: row.campaign,
    spendPaise: row.spend_paise,
    results: row.results,
    traits: adTraits(row),
  }));

export function resultKindOf(model: BusinessModel): ResultKind {
  switch (model) {
    case "ecommerce":
      return "orders";
    case "lead_gen":
      return "leads";
    default: {
      const unreachable: never = model;
      return unreachable;
    }
  }
}

export async function creativeHistory(
  db: Database,
  input: { readonly clientId: string; readonly timeZone: string; readonly at: Date; readonly result: ResultKind },
): Promise<readonly PastAd[]> {
  const to = addDays(localDate(input.at, input.timeZone), 1);
  const counted = input.result === "orders" ? sql`d.platform_orders` : sql`d.platform_leads`;
  const rows = await db.execute(sql`
    select d.campaign_id as campaign, sum(d.spend_paise) as spend_paise, sum(${counted}) as results,
      c.format, c.title, c.body
    from ${cleanObject(input.clientId, "ad_daily")} d
    join ${cleanObject(input.clientId, "creative_ads")} a on a.platform = d.platform and a.ad_id = d.ad_id
    join ${cleanObject(input.clientId, "creatives")} c on c.platform = a.platform and c.creative_id = a.creative_id
    where d.platform = 'meta' and ${counted} is not null
      and (a.changed_on is null or d.date > a.changed_on)
      and d.date >= (${to}::date - make_interval(months => ${LIMITS.adScoreHistoryMonths}))::date and d.date < ${to}::date
    group by d.campaign_id, d.ad_id, c.format, c.title, c.body
    having sum(d.spend_paise) > 0
    order by sum(d.spend_paise) desc, d.ad_id
    limit ${LIMITS.adScoreHistoryRows}
  `);
  return rows.map((row) => pastAdSchema.parse(row));
}

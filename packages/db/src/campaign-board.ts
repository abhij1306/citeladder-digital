import { addDays, LIMITS, PLATFORMS, type PeriodRange } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { cleanSchemaName } from "./clean.ts";
import type { Database } from "./connection.ts";

const count = z.coerce.number().int().nonnegative();

const campaignRowSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    campaign_id: z.string(),
    name: z.string(),
    status: z.string(),
    audience: z.string().nullable(),
    scheduled_at: z.coerce.date().nullable(),
    spend_paise: count.nullable(),
    clicks: count.nullable(),
    orders: count.nullable(),
    revenue_paise: count.nullable(),
  })
  .transform((row) => ({
    platform: row.platform,
    campaignId: row.campaign_id,
    name: row.name,
    status: row.status,
    audience: row.audience,
    scheduledAt: row.scheduled_at,
    spendPaise: row.spend_paise,
    clicks: row.clicks,
    orders: row.orders,
    revenuePaise: row.revenue_paise,
  }));
export type CampaignSummary = z.output<typeof campaignRowSchema>;

const calendarRowSchema = z
  .object({
    platform: z.enum(PLATFORMS),
    ref: z.string(),
    title: z.string().nullable(),
    post_channel: z.string().nullable(),
    scheduled_at: z.coerce.date(),
  })
  .transform((row) => ({
    platform: row.platform,
    ref: row.ref,
    title: row.title,
    postChannel: row.post_channel,
    scheduledAt: row.scheduled_at,
  }));
export type CalendarEntry = z.output<typeof calendarRowSchema>;

export type CampaignBoard = {
  readonly campaigns: readonly CampaignSummary[];
  readonly calendar: readonly CalendarEntry[];
  readonly hasHistory: boolean;
};

const historySchema = z.object({ has_history: z.boolean() });

export type CampaignBoardQuery = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly period: PeriodRange;
  readonly week: PeriodRange;
};

export async function campaignBoard(db: Database, query: CampaignBoardQuery): Promise<CampaignBoard> {
  const schema = sql.identifier(cleanSchemaName(query.clientId));
  const window = (range: PeriodRange) => sql`${range.from}::date, ${addDays(range.to, 1)}::date, ${query.timeZone}`;
  const [campaigns, calendar, history] = await Promise.all([
    db.execute(sql`select * from ${schema}.v_campaign_summary(${window(query.period)}) limit ${LIMITS.campaignRows}`),
    db.execute(sql`select * from ${schema}.campaign_calendar(${window(query.week)}) limit ${LIMITS.calendarItems}`),
    db.execute(
      sql`select exists (select 1 from ${schema}.campaigns) or exists (select 1 from ${schema}.social_posts) as has_history`,
    ),
  ]);
  return {
    campaigns: campaigns.map((row) => campaignRowSchema.parse(row)),
    calendar: calendar.map((row) => calendarRowSchema.parse(row)),
    hasHistory: history.some((row) => historySchema.parse(row).has_history),
  };
}

import {
  addDays,
  AD_PLATFORMS,
  ALERT_GOAL_METRICS,
  ALERT_RULES,
  alertMessage,
  alertSettings,
  canRepeat,
  cappedPerRule,
  clippedText,
  evaluateAlerts,
  GOAL_METRICS_BY_MODEL,
  LIMITS,
  SALES_CHANNELS,
  sourcesReach,
  type AlertDraft,
  type AlertFacts,
  type AlertRule,
  type AlertSettings,
  type GoalFact,
  type LeadDay,
  type SummaryFacts,
  type TeamMessage,
  type TeamMessageKind,
} from "@citeladder/core";
import { and, desc, eq, gte, inArray, notExists, sql } from "drizzle-orm";
import { z } from "zod";
import { alertRecipients, alertRules, alerts, teamMessages } from "./alert-schema.ts";
import type { Database } from "./connection.ts";
import { goalMonth, goalTargets, sourceSpans } from "./goals.ts";
import { adDataThrough, cleanObject } from "./insights.ts";
import { actions, connections } from "./schema.ts";

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type AlertClient = {
  readonly id: string;
  readonly name: string;
  readonly timeZone: string;
  readonly sellsOnline: boolean;
};

export type AlertMoment = { readonly today: string; readonly now: Date };

const HOUR_MS = 3_600_000;
const whole = z.coerce.number().int();
const spendDaySchema = z
  .object({ date: z.string(), spend_paise: whole })
  .transform((row) => ({ date: row.date, spendPaise: row.spend_paise }));
const orderDaySchema = z
  .object({ date: z.string(), orders: whole, revenue_paise: whole })
  .transform((row) => ({ date: row.date, orders: row.orders, revenuePaise: row.revenue_paise }));
const lowStockSchema = z
  .object({
    channel: z.enum(SALES_CHANNELS),
    product_id: z.string(),
    title: z.string(),
    days_cover: z.number(),
    observed_on: z.string(),
  })
  .transform((row) => ({
    channel: row.channel,
    productId: row.product_id,
    title: row.title,
    daysCover: row.days_cover,
    observedOn: row.observed_on,
  }));

const seenSchema = z.object({ seen_on: z.string().nullable() });

async function ordersSeenOn(db: Database, client: AlertClient): Promise<string | null> {
  const [row] = await db.execute(sql`
    select (greatest(
      (select max(created_at) from ${cleanObject(client.id, "orders")} where channel = 'shopify'),
      (select max(${connections.lastSyncAt}) from ${connections}
        where ${connections.clientId} = ${client.id} and ${connections.kind} = 'shopify')
    ) at time zone ${client.timeZone})::date::text as seen_on`);
  return seenSchema.parse(row).seen_on;
}

async function goalFacts(db: Database, client: AlertClient, today: string): Promise<GoalFact[]> {
  const month = today.slice(0, 7);
  const scope = { clientId: client.id, timeZone: client.timeZone };
  const targets = (await goalTargets(db, { clientId: client.id, from: month, to: month })).get(month);
  if (targets === undefined) return [];
  const [spans, adsThrough] = await Promise.all([sourceSpans(db, scope), adDataThrough(db, client.id)]);
  const slowest = { ...spans, spend: spans.spend && { ...spans.spend, last: adsThrough ?? spans.spend.last } };
  const yesterday = addDays(today, -1);
  const readings = await goalMonth(db, { ...scope, month, today, spans });
  const inModel = new Set<string>(GOAL_METRICS_BY_MODEL[client.sellsOnline ? "ecommerce" : "lead_gen"]);
  return ALERT_GOAL_METRICS.filter((metric) => inModel.has(metric) && sourcesReach(metric, slowest, yesterday)).flatMap(
    (metric) => {
      const [target, reading] = [targets[metric], readings.get(metric)];
      return target === undefined || reading === undefined ? [] : [{ metric, month, target, ...reading }];
    },
  );
}

const leadDaySchema = z.object({ date: z.string(), leads: whole });

async function leadDays(db: Database, client: AlertClient, today: string): Promise<LeadDay[]> {
  if (client.sellsOnline) return [];
  const rows = await db.execute(sql`
    select (created_at at time zone ${client.timeZone})::date::text as date, count(*) as leads
    from ${cleanObject(client.id, "leads")}
    where created_at >= ${addDays(today, -LIMITS.alertHistoryDays)}::date::timestamp at time zone ${client.timeZone}
      and created_at < ${today}::date::timestamp at time zone ${client.timeZone}
    group by 1 order by 1`);
  return rows.map((row) => leadDaySchema.parse(row));
}

async function dailyFacts(db: Database, client: AlertClient, today: string) {
  const from = addDays(today, -LIMITS.alertHistoryDays);
  const platforms = sql.join(
    AD_PLATFORMS.map((platform) => sql`${platform}`),
    sql`, `,
  );
  const [spend, orders, adsThrough, seenOn] = await Promise.all([
    db.execute(sql`
      select date::text as date, sum(spend_paise) as spend_paise from ${cleanObject(client.id, "ad_daily")}
      where platform in (${platforms}) and date >= ${from}::date and date < ${today}::date
      group by date order by date`),
    db.execute(sql`
      select (created_at at time zone ${client.timeZone})::date::text as date,
        count(*) as orders, sum(total_paise) as revenue_paise
      from ${cleanObject(client.id, "period_orders")}(${from}::date, ${today}::date, ${client.timeZone})
      group by 1 order by 1`),
    adDataThrough(db, client.id),
    ordersSeenOn(db, client),
  ]);
  return {
    today,
    sellsOnline: client.sellsOnline,
    adsThrough,
    ordersThrough: seenOn === null ? null : addDays(seenOn, -1),
    spend: spend.map((row) => spendDaySchema.parse(row)),
    orders: orders.map((row) => orderDaySchema.parse(row)),
  };
}

export async function alertFacts(db: Database, client: AlertClient, at: AlertMoment): Promise<AlertFacts> {
  const [daily, goals, lowStock, broken, urgent] = await Promise.all([
    dailyFacts(db, client, at.today),
    goalFacts(db, client, at.today),
    db.execute(sql`
      select c.channel, c.product_id, c.title, c.days_cover,
        (l.observed_at at time zone ${client.timeZone})::date::text as observed_on
      from ${cleanObject(client.id, "v_stock_cover")}(
        ${at.today}::date, ${LIMITS.alertStockWindowDays}::integer, ${client.timeZone}
      ) c
      join ${cleanObject(client.id, "listings")} l on l.channel = c.channel and l.product_id = c.product_id
      where c.ads_running and c.days_cover is not null
      order by c.days_cover, c.channel, c.product_id`),
    db
      .select({ id: connections.id, kind: connections.kind, error: connections.lastError })
      .from(connections)
      .where(and(eq(connections.clientId, client.id), eq(connections.state, "attention")))
      .orderBy(connections.kind)
      .limit(LIMITS.connectionRows),
    db
      .select({ id: actions.id, title: actions.title })
      .from(actions)
      .where(
        and(
          eq(actions.clientId, client.id),
          eq(actions.status, "to_review"),
          eq(actions.priority, "high"),
          notExists(
            db
              .select({ id: alerts.id })
              .from(alerts)
              .where(
                and(
                  eq(alerts.clientId, client.id),
                  eq(alerts.rule, "high_priority_action"),
                  eq(alerts.subject, sql`${actions.id}::text`),
                ),
              ),
          ),
          gte(actions.createdAt, new Date(at.now.getTime() - LIMITS.alertActionLookbackHours * HOUR_MS)),
        ),
      )
      .orderBy(desc(actions.createdAt))
      .limit(LIMITS.alertCandidates),
  ]);
  return {
    ...daily,
    goals,
    lowStock: lowStock.map((row) => lowStockSchema.parse(row)),
    brokenConnections: broken,
    highPriorityActions: urgent,
  };
}

export async function clientAlertSettings(db: Database, clientId: string): Promise<AlertSettings> {
  const rows = await db
    .select({ rule: alertRules.rule, enabled: alertRules.enabled, threshold: alertRules.threshold })
    .from(alertRules)
    .where(eq(alertRules.clientId, clientId))
    .limit(ALERT_RULES.length);
  return alertSettings(rows);
}

type Raised = { readonly rule: AlertRule; readonly subject: string; readonly createdAt: Date };

const keyOf = (alert: Pick<Raised, "rule" | "subject">) => `${alert.rule}:${alert.subject}`;

async function notRaisedYet(
  tx: Transaction,
  drafts: readonly AlertDraft[],
  scope: { readonly clientId: string; readonly now: Date },
): Promise<AlertDraft[]> {
  if (drafts.length === 0) return [];
  const earlier = await tx
    .selectDistinctOn([alerts.rule, alerts.subject], {
      rule: alerts.rule,
      subject: alerts.subject,
      createdAt: alerts.createdAt,
    })
    .from(alerts)
    .where(
      and(
        eq(alerts.clientId, scope.clientId),
        inArray(
          alerts.subject,
          drafts.map((draft) => draft.subject),
        ),
      ),
    )
    .orderBy(alerts.rule, alerts.subject, desc(alerts.createdAt));
  const last = new Map(earlier.map((row) => [keyOf(row), row.createdAt]));
  const repeatFrom = new Date(scope.now.getTime() - LIMITS.alertRepeatDays * 24 * HOUR_MS);
  return drafts.filter((draft) => {
    const raised = last.get(keyOf(draft));
    return raised === undefined || (canRepeat(draft.rule) && raised <= repeatFrom);
  });
}

type Outgoing = {
  readonly clientId: string;
  readonly kind: Exclude<TeamMessageKind, "test">;
  readonly ref: string;
  readonly message: TeamMessage;
  readonly now: Date;
};

async function queueMessages(tx: Transaction, outgoing: Outgoing): Promise<number> {
  const wants = outgoing.kind === "alert" ? alertRecipients.alerts : alertRecipients.dailySummary;
  const recipients = await tx
    .select({ id: alertRecipients.id })
    .from(alertRecipients)
    .where(and(eq(alertRecipients.clientId, outgoing.clientId), eq(wants, true)))
    .limit(LIMITS.alertRecipients);
  if (recipients.length === 0) return 0;
  const queued = await tx
    .insert(teamMessages)
    .values(
      recipients.map((recipient) => ({
        clientId: outgoing.clientId,
        recipientId: recipient.id,
        kind: outgoing.kind,
        ref: outgoing.ref,
        message: outgoing.message,
        createdAt: outgoing.now,
      })),
    )
    .onConflictDoNothing({ target: [teamMessages.recipientId, teamMessages.kind, teamMessages.ref] })
    .returning({ id: teamMessages.id });
  return queued.length;
}

export type AlertRound = { readonly raised: number; readonly queued: number };

export async function raiseAlerts(db: Database, client: AlertClient, at: AlertMoment): Promise<AlertRound> {
  const [facts, settings] = await Promise.all([alertFacts(db, client, at), clientAlertSettings(db, client.id)]);
  const drafts = evaluateAlerts(facts, settings).map((draft) => ({
    ...draft,
    title: clippedText(draft.title, LIMITS.alertTitleChars),
    detail: clippedText(draft.detail, LIMITS.alertDetailChars),
  }));
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`alerts:${client.id}`}))`);
    const fresh = cappedPerRule(await notRaisedYet(tx, drafts, { clientId: client.id, now: at.now }));
    const message = alertMessage(client.name, fresh);
    if (message === null) return { raised: 0, queued: 0 };
    const [first] = await tx
      .insert(alerts)
      .values(fresh.map((draft) => ({ ...draft, clientId: client.id, createdAt: at.now })))
      .returning({ id: alerts.id });
    if (first === undefined) return { raised: 0, queued: 0 };
    const queued = await queueMessages(tx, {
      clientId: client.id,
      kind: "alert",
      ref: first.id,
      message,
      now: at.now,
    });
    return { raised: fresh.length, queued };
  });
}

export async function summaryFacts(db: Database, client: AlertClient, at: AlertMoment): Promise<SummaryFacts> {
  const [daily, goals, leads, review, recent] = await Promise.all([
    dailyFacts(db, client, at.today),
    goalFacts(db, client, at.today),
    leadDays(db, client, at.today),
    db
      .select({
        toReview: sql<number>`count(*)::int`,
        highPriority: sql<number>`(count(*) filter (where ${actions.priority} = 'high'))::int`,
      })
      .from(actions)
      .where(and(eq(actions.clientId, client.id), eq(actions.status, "to_review"))),
    db
      .select({ title: alerts.title })
      .from(alerts)
      .where(and(eq(alerts.clientId, client.id), gte(alerts.createdAt, new Date(at.now.getTime() - 24 * HOUR_MS))))
      .orderBy(desc(alerts.createdAt))
      .limit(LIMITS.alertRowsShown),
  ]);
  return {
    ...daily,
    goals,
    leads,
    toReview: review[0]?.toReview ?? 0,
    highPriority: review[0]?.highPriority ?? 0,
    alertTitles: recent.map((row) => row.title),
  };
}

export function queueDailySummary(
  db: Database,
  summary: { readonly clientId: string; readonly message: TeamMessage; readonly at: AlertMoment },
): Promise<number> {
  return db.transaction((tx) =>
    queueMessages(tx, {
      clientId: summary.clientId,
      kind: "daily_summary",
      ref: summary.at.today,
      message: summary.message,
      now: summary.at.now,
    }),
  );
}

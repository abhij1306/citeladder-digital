import { addDays, LIMITS, localDate, zonedMidnight } from "@citeladder/core";
import { cleanObject, cleanTablesFor, type Database } from "@citeladder/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { isCountedOrder } from "../match/rules.ts";
import { landingParams } from "../refresh/shopify.ts";
import { FLOW_SEND_STEPS, type SendStep } from "@citeladder/adapters/n8n";

export type AttributionFlow = {
  readonly flowRef: string;
  readonly template: string | null;
  readonly offerCode: string | null;
};
export type FlowStepDayRow = {
  readonly flowRef: string;
  readonly stepRef: string;
  readonly date: string;
  readonly entered: number;
  readonly completed: number;
};
export type AttributionOrder = {
  readonly orderId: string;
  readonly day: string;
  readonly revenuePaise: number;
  readonly customerKey: string | null;
  readonly utmCampaign: string | null;
  readonly utmContent: string | null;
  readonly codes: readonly string[];
};
export type FlowCredit = {
  readonly flowRef: string;
  readonly stepRef: string;
  readonly date: string;
  readonly orders: number;
  readonly revenuePaise: number;
};

type Method = "coupon" | "utm_flow" | "utm_template";

const METHOD_RANK: Readonly<Record<Method, number>> = { coupon: 2, utm_flow: 1, utm_template: 0 };
type Touch = { readonly stepRef: string; readonly date: string; readonly rank: number };
type Candidate = Touch & { readonly flowRef: string; readonly method: Method };

const templateSends = new Map<string, readonly SendStep[]>(Object.entries(FLOW_SEND_STEPS));

function folded(value: string | null): string {
  return (value ?? "").trim().toLowerCase();
}

function methodFor(flow: AttributionFlow, order: AttributionOrder): Method | null {
  const code = folded(flow.offerCode);
  if (code !== "" && order.codes.some((used) => folded(used) === code)) return "coupon";
  const utm = folded(order.utmCampaign);
  if (utm === "") return null;
  if (utm === folded(flow.flowRef)) return "utm_flow";
  if (utm === folded(flow.template)) return "utm_template";
  return null;
}

function contentKey(value: string): string {
  return folded(value).replaceAll(/[^a-z0-9]+/g, "_");
}

function touchSteps(
  flow: AttributionFlow,
  method: Method,
  utmContent: string | null,
): ReadonlyMap<string, number> | null {
  const sends = templateSends.get(flow.template ?? "") ?? [];
  const offered = sends.filter((send) => send.sendsOfferCode);
  const named = sends.filter((send) => utmContent !== null && contentKey(send.node) === contentKey(utmContent));
  const byMethod = method === "coupon" && offered.length > 0 ? offered : sends;
  const steps = method !== "coupon" && named.length > 0 ? named : byMethod;
  return steps.length === 0 ? null : new Map(steps.map((send, index) => [send.node, index]));
}

function laterTouch(left: Touch | null, right: Touch): Touch {
  if (left === null) return right;
  if (left.date !== right.date) return left.date > right.date ? left : right;
  return left.rank >= right.rank ? left : right;
}

function lastTouch(
  rows: readonly FlowStepDayRow[],
  input: { readonly steps: ReadonlyMap<string, number> | null; readonly day: string },
): Touch | null {
  const earliest = addDays(input.day, -LIMITS.flowAttributionDays);
  return rows.reduce<Touch | null>((best, row) => {
    if (row.completed <= 0 || row.date > input.day || row.date < earliest) return best;
    const rank = input.steps === null ? 0 : input.steps.get(row.stepRef);
    return rank === undefined ? best : laterTouch(best, { stepRef: row.stepRef, date: row.date, rank });
  }, null);
}

function better(left: Candidate, right: Candidate): Candidate {
  if (left.method !== right.method) return METHOD_RANK[left.method] > METHOD_RANK[right.method] ? left : right;
  if (left.date !== right.date) return left.date > right.date ? left : right;
  return left.flowRef <= right.flowRef ? left : right;
}

export function attributeFlowOrders(input: {
  readonly flows: readonly AttributionFlow[];
  readonly days: readonly FlowStepDayRow[];
  readonly orders: readonly AttributionOrder[];
}): FlowCredit[] {
  const rowsByFlow = new Map(
    input.flows.map((flow) => [flow.flowRef, input.days.filter((row) => row.flowRef === flow.flowRef)]),
  );
  const counted = new Set<string>();
  const credits = new Map<
    string,
    { flowRef: string; stepRef: string; date: string; orders: number; revenuePaise: number }
  >();
  const ordered = input.orders.toSorted(
    (left, right) => left.day.localeCompare(right.day) || left.orderId.localeCompare(right.orderId),
  );
  for (const order of ordered) {
    const candidates = input.flows.flatMap((flow): Candidate[] => {
      const method = methodFor(flow, order);
      if (method === null) return [];
      const touch = lastTouch(rowsByFlow.get(flow.flowRef) ?? [], {
        steps: touchSteps(flow, method, order.utmContent),
        day: order.day,
      });
      return touch === null ? [] : [{ ...touch, flowRef: flow.flowRef, method }];
    });
    const chosen = candidates.reduce<Candidate | null>(
      (best, next) => (best === null ? next : better(best, next)),
      null,
    );
    if (chosen === null) continue;
    if (order.customerKey !== null) {
      const contact = `${chosen.flowRef}|${chosen.stepRef}|${chosen.date}|${order.customerKey}`;
      if (counted.has(contact)) continue;
      counted.add(contact);
    }
    const key = `${chosen.flowRef}|${chosen.stepRef}|${order.day}`;
    const credit = credits.get(key) ?? {
      flowRef: chosen.flowRef,
      stepRef: chosen.stepRef,
      date: order.day,
      orders: 0,
      revenuePaise: 0,
    };
    credit.orders += 1;
    credit.revenuePaise += order.revenuePaise;
    credits.set(key, credit);
  }
  return [...credits.values()];
}

const flowSchema = z
  .object({ flow_ref: z.string(), template: z.string().nullable(), offer_code: z.string().nullable() })
  .transform((row) => ({ flowRef: row.flow_ref, template: row.template, offerCode: row.offer_code }));
const daySchema = z
  .object({
    flow_ref: z.string(),
    step_ref: z.string(),
    date: z.string(),
    entered: z.coerce.number(),
    completed: z.coerce.number(),
  })
  .transform((row) => ({
    flowRef: row.flow_ref,
    stepRef: row.step_ref,
    date: row.date,
    entered: row.entered,
    completed: row.completed,
  }));
const orderSchema = z.object({
  order_id: z.string(),
  day: z.string(),
  total_paise: z.coerce.number(),
  customer_key: z.string().nullable(),
  utm_campaign: z.string().nullable(),
  landing_site: z.string().nullable(),
  discount_codes: z.array(z.string()),
  financial_status: z.string(),
  cancelled: z.boolean(),
});

export function utmContentOf(landingSite: string | null): string | null {
  return landingParams(landingSite).get("utm_content");
}

export type AttributionScope = { readonly clientId: string; readonly timeZone: string; readonly now: Date };

async function attributionInput(db: Database, scope: AttributionScope, from: string) {
  const table = (name: string) => cleanObject(scope.clientId, name);
  const flows = (
    await db.execute(sql`select flow_ref, template, params ->> 'offer_code' as offer_code from ${table("flows")}`)
  ).map((row) => flowSchema.parse(row));
  const refs = JSON.stringify(flows.flatMap((flow) => [flow.flowRef, flow.template ?? ""].map(folded)).filter(Boolean));
  const codes = JSON.stringify(flows.map((flow) => folded(flow.offerCode)).filter(Boolean));
  const [days, orders] = await Promise.all([
    db.execute(sql`
      select flow_ref, step_ref, date::text as date, entered, completed from ${table("flow_steps_daily")}
      where date >= ${addDays(from, -LIMITS.flowAttributionDays)}::date`),
    db.execute(sql`
      select order_id, (created_at at time zone ${scope.timeZone})::date::text as day, total_paise, customer_key,
             utm_campaign, landing_site, discount_codes, financial_status, cancelled_at is not null as cancelled
      from ${table("orders")}
      where channel = 'shopify'
        and created_at >= ${zonedMidnight(from, scope.timeZone).toISOString()}::timestamptz
        and (lower(trim(utm_campaign)) in (select jsonb_array_elements_text(${refs}::jsonb))
          or exists (select 1 from unnest(discount_codes) used
                     where lower(trim(used)) in (select jsonb_array_elements_text(${codes}::jsonb))))`),
  ]);
  return {
    flows,
    days: days.map((row) => daySchema.parse(row)),
    orders: orders
      .map((row) => orderSchema.parse(row))
      .filter((row) => isCountedOrder({ financialStatus: row.financial_status, cancelled: row.cancelled }))
      .map((row) => ({
        orderId: row.order_id,
        day: row.day,
        revenuePaise: row.total_paise,
        customerKey: row.customer_key,
        utmCampaign: row.utm_campaign,
        utmContent: utmContentOf(row.landing_site),
        codes: row.discount_codes,
      })),
  };
}

export async function attributeFlows(
  db: Database,
  scope: AttributionScope,
): Promise<Readonly<Record<string, number | string>>> {
  const from = addDays(localDate(scope.now, scope.timeZone), -LIMITS.flowAttributionLookbackDays);
  const input = await attributionInput(db, scope, from);
  const credits = attributeFlowOrders(input);
  const table = cleanTablesFor(scope.clientId).flowStepsDaily;
  await db.transaction(async (tx) => {
    await tx.execute(sql`
      update ${cleanObject(scope.clientId, "flow_steps_daily")} set orders = 0, revenue_paise = 0
      where date >= ${from}::date and (orders > 0 or revenue_paise > 0)`);
    if (credits.length === 0) return;
    await tx
      .insert(table)
      .values(credits)
      .onConflictDoUpdate({
        target: [table.flowRef, table.stepRef, table.date],
        set: { orders: sql`excluded.orders`, revenuePaise: sql`excluded.revenue_paise` },
      });
  });
  if (input.flows.length === 0) return { skipped: "no flows" };
  return {
    flows: input.flows.length,
    ordersMatched: credits.reduce((total, credit) => total + credit.orders, 0),
    revenuePaise: credits.reduce((total, credit) => total + credit.revenuePaise, 0),
    from,
  };
}

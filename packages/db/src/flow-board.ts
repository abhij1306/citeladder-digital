import { addDays, LIMITS, type PeriodRange } from "@citeladder/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { cleanSchemaName } from "./clean.ts";
import type { Database } from "./connection.ts";

const count = z.coerce.number().int().nonnegative();

const flowSchema = z
  .object({
    flow_ref: z.string(),
    workflow_id: z.string(),
    name: z.string(),
    template: z.string().nullable(),
    active: z.boolean(),
    params: z.record(z.string(), z.unknown()).nullable(),
    synced_at: z.coerce.date(),
  })
  .transform((row) => ({
    flowRef: row.flow_ref,
    workflowId: row.workflow_id,
    name: row.name,
    template: row.template,
    active: row.active,
    params: row.params,
    syncedAt: row.synced_at,
  }));
export type FlowRow = z.output<typeof flowSchema>;

const stepSchema = z
  .object({
    flow_ref: z.string(),
    step_ref: z.string(),
    entered: count,
    completed: count,
    orders: count,
    revenue_paise: count,
  })
  .transform((row) => ({
    flowRef: row.flow_ref,
    stepRef: row.step_ref,
    entered: row.entered,
    completed: row.completed,
    orders: row.orders,
    revenuePaise: row.revenue_paise,
  }));
export type StepTotal = z.output<typeof stepSchema>;

export type FlowBoard = { readonly flows: readonly FlowRow[]; readonly steps: readonly StepTotal[] };

export type StepQuery = { readonly clientId: string; readonly range: PeriodRange; readonly flowRef?: string };

export async function stepTotals(db: Database, query: StepQuery): Promise<StepTotal[]> {
  const schema = sql.identifier(cleanSchemaName(query.clientId));
  const onlyFlow = query.flowRef === undefined ? sql`` : sql`and flow_ref = ${query.flowRef}`;
  const rows = await db.execute(sql`select flow_ref, step_ref, sum(entered) as entered, sum(completed) as completed,
      sum(orders) as orders, sum(revenue_paise) as revenue_paise
    from ${schema}.flow_steps_daily
    where date >= ${query.range.from}::date and date < ${addDays(query.range.to, 1)}::date ${onlyFlow}
    group by flow_ref, step_ref
    order by flow_ref, step_ref
    limit ${LIMITS.flowStepRows}`);
  return rows.map((row) => stepSchema.parse(row));
}

export async function flowBoard(db: Database, query: StepQuery): Promise<FlowBoard> {
  const schema = sql.identifier(cleanSchemaName(query.clientId));
  const [flows, steps] = await Promise.all([
    db.execute(sql`select * from ${schema}.flows order by name, flow_ref limit ${LIMITS.flowRows}`),
    stepTotals(db, query),
  ]);
  return { flows: flows.map((row) => flowSchema.parse(row)), steps };
}

export async function flowByRef(
  db: Database,
  input: { readonly clientId: string; readonly flowRef: string },
): Promise<FlowRow | undefined> {
  const schema = sql.identifier(cleanSchemaName(input.clientId));
  const rows = await db.execute(sql`select * from ${schema}.flows where flow_ref = ${input.flowRef}`);
  return rows.map((row) => flowSchema.parse(row))[0];
}

export type FlowChange =
  | { readonly kind: "active"; readonly active: boolean }
  | { readonly kind: "params"; readonly params: Readonly<Record<string, string | number>> };

export async function recordFlowChange(
  db: Database,
  input: { readonly clientId: string; readonly flowRef: string; readonly change: FlowChange },
): Promise<void> {
  const schema = sql.identifier(cleanSchemaName(input.clientId));
  const { change } = input;
  const set =
    change.kind === "active"
      ? sql`active = ${change.active}`
      : sql`params = coalesce(params, '{}'::jsonb) || ${JSON.stringify(change.params)}::jsonb`;
  await db.execute(sql`update ${schema}.flows set ${set}, synced_at = now() where flow_ref = ${input.flowRef}`);
}

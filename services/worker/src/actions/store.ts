import {
  approvalPayloadSchema,
  measurementSchema,
  proposalSchema,
  type ActionEventType,
  type ActionStatus,
  type CheckKey,
  type ExecutionInput,
  type Measurement,
  type Proposal,
} from "@citeladder/core";
import { schema, type Database } from "@citeladder/db";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";

export type StoredAction = {
  readonly id: string;
  readonly clientId: string;
  readonly checkKey: CheckKey;
  readonly title: string;
  readonly status: ActionStatus;
  readonly fingerprint: string;
  readonly proposal: Proposal;
  readonly measurement: Measurement;
};

export type ActionRef = { readonly clientId: string; readonly actionId: string };

export const actionJobPayloadSchema = z.object({ clientId: z.string().min(1), actionId: z.uuid() });

const columns = {
  id: schema.actions.id,
  clientId: schema.actions.clientId,
  checkKey: schema.actions.checkKey,
  title: schema.actions.title,
  status: schema.actions.status,
  fingerprint: schema.actions.fingerprint,
  proposal: schema.actions.proposal,
  measurement: schema.actions.measurement,
};

type Row = Pick<typeof schema.actions.$inferSelect, keyof typeof columns>;

function parsed(row: Row): StoredAction {
  return {
    ...row,
    proposal: proposalSchema.parse(row.proposal),
    measurement: measurementSchema.parse(row.measurement),
  };
}

function readable(row: Row): StoredAction[] {
  const proposal = proposalSchema.safeParse(row.proposal);
  const measurement = measurementSchema.safeParse(row.measurement);
  return proposal.success && measurement.success
    ? [{ ...row, proposal: proposal.data, measurement: measurement.data }]
    : [];
}

export async function loadAction(db: Database, ref: ActionRef): Promise<StoredAction | null> {
  const [row] = await db
    .select(columns)
    .from(schema.actions)
    .where(and(eq(schema.actions.clientId, ref.clientId), eq(schema.actions.id, ref.actionId)));
  return row === undefined ? null : parsed(row);
}

export type ActionBatch = {
  readonly actions: StoredAction[];
  readonly unreadable: number;
  readonly next: string | null;
};

export async function actionsIn(
  db: Database,
  input: {
    readonly clientId: string;
    readonly status: ActionStatus;
    readonly after: string | null;
    readonly limit: number;
  },
): Promise<ActionBatch> {
  const rows = await db
    .select(columns)
    .from(schema.actions)
    .where(
      and(
        eq(schema.actions.clientId, input.clientId),
        eq(schema.actions.status, input.status),
        input.after === null ? undefined : gt(schema.actions.id, input.after),
      ),
    )
    .orderBy(schema.actions.id)
    .limit(input.limit);
  const actions = rows.flatMap(readable);
  const last = rows.at(-1);
  return {
    actions,
    unreadable: rows.length - actions.length,
    next: rows.length < input.limit || last === undefined ? null : last.id,
  };
}

export type NewEvent = {
  readonly type: ActionEventType;
  readonly payload: Readonly<Record<string, unknown>>;
};

export type Transition = {
  readonly from: readonly ActionStatus[];
  readonly to: ActionStatus;
  readonly event: NewEvent | null;
  readonly at: Date;
};

export function transition(db: Database, ref: ActionRef, change: Transition): Promise<boolean> {
  return db.transaction(async (tx) => {
    const updated = await tx
      .update(schema.actions)
      .set({ status: change.to, updatedAt: change.at })
      .where(
        and(
          eq(schema.actions.clientId, ref.clientId),
          eq(schema.actions.id, ref.actionId),
          inArray(schema.actions.status, [...change.from]),
        ),
      )
      .returning({ id: schema.actions.id });
    if (updated.length === 0) return false;
    if (change.event !== null) {
      await tx.insert(schema.actionEvents).values({
        clientId: ref.clientId,
        actionId: ref.actionId,
        type: change.event.type,
        actor: "system",
        payload: change.event.payload,
        at: change.at,
      });
    }
    return true;
  });
}

export async function addNote(db: Database, ref: ActionRef, note: { readonly payload: object; readonly at: Date }) {
  await db.insert(schema.actionEvents).values({
    clientId: ref.clientId,
    actionId: ref.actionId,
    type: "note",
    actor: "system",
    payload: note.payload,
    at: note.at,
  });
}

export async function holdingAction<T>(db: Database, ref: ActionRef, run: () => Promise<T>): Promise<T | "held"> {
  const key = `action:${ref.clientId}:${ref.actionId}`;
  const session = await db.$client.reserve();
  try {
    const [lock] = await session<{ locked: boolean }[]>`
      select pg_try_advisory_lock(hashtextextended(${key}, 0)) as locked`;
    if (lock?.locked !== true) return "held";
    try {
      return await run();
    } finally {
      await session`select pg_advisory_unlock(hashtextextended(${key}, 0))`;
    }
  } finally {
    session.release();
  }
}

export type StoredEvent = { readonly payload: unknown; readonly at: Date };

export function latestEvents(
  db: Database,
  input: ActionRef & { readonly type: ActionEventType },
): Promise<StoredEvent[]> {
  return db
    .select({ payload: schema.actionEvents.payload, at: schema.actionEvents.at })
    .from(schema.actionEvents)
    .where(
      and(
        eq(schema.actionEvents.clientId, input.clientId),
        eq(schema.actionEvents.actionId, input.actionId),
        eq(schema.actionEvents.type, input.type),
      ),
    )
    .orderBy(desc(schema.actionEvents.at));
}

export type Approval =
  | { readonly kind: "none" }
  | { readonly kind: "input"; readonly input: ExecutionInput }
  | { readonly kind: "invalid"; readonly note: string };

export async function approvedInput(db: Database, ref: ActionRef): Promise<Approval> {
  const [approved] = await latestEvents(db, { ...ref, type: "approved" });
  const parsed = approvalPayloadSchema.safeParse(approved?.payload ?? {});
  if (!parsed.success) return { kind: "invalid", note: "the approval's execution input does not parse" };
  const input = parsed.data.execution;
  return input === undefined ? { kind: "none" } : { kind: "input", input };
}

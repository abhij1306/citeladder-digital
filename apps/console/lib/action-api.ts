import { activeClientById, actionClient, type Database, type SwitcherClient } from "@citeladder/db";
import { z } from "zod";
import { database } from "./db";

const idSchema = z.uuid();

export type ActionScope = { readonly db: Database; readonly actionId: string; readonly client: SwitcherClient };

export async function actionScope(rawId: string): Promise<ActionScope | null> {
  const id = idSchema.safeParse(rawId);
  if (!id.success) return null;
  const db = database();
  const clientId = await actionClient(db, id.data);
  const client = clientId === null ? undefined : await activeClientById(db, clientId);
  return client === undefined ? null : { db, actionId: id.data, client };
}

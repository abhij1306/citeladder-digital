import { activeClientById, activeClientsWithOpenActions, type SwitcherClient } from "@citeladder/db";
import { notFound } from "next/navigation";
import { cache } from "react";
import { requireUser } from "./auth/viewer";
import { database } from "./db";

export const activeClients = cache(() => activeClientsWithOpenActions(database()));

export async function requireClient(slug: string): Promise<SwitcherClient> {
  await requireUser();
  const client = await activeClientById(database(), slug);
  if (client === undefined) notFound();
  return client;
}

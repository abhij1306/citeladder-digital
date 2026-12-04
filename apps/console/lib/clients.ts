import { activeClientsWithOpenActions, type SwitcherClient } from "@citeladder/db";
import { notFound } from "next/navigation";
import { cache } from "react";
import { database } from "./db";

export const activeClients = cache(() => activeClientsWithOpenActions(database()));

export async function requireClient(slug: string): Promise<SwitcherClient> {
  const client = (await activeClients()).find((candidate) => candidate.id === slug);
  if (client === undefined) notFound();
  return client;
}

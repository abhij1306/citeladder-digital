import { activeClientById, activeClientsWithOpenActions, type SwitcherClient } from "@citeladder/db";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { requireUser } from "./auth/viewer";
import { showsPage } from "./client-pages";
import { database } from "./db";

export const activeClients = cache(() => activeClientsWithOpenActions(database()));

export async function requireClient(slug: string): Promise<SwitcherClient> {
  await requireUser();
  const client = await activeClientById(database(), slug);
  if (client === undefined) notFound();
  return client;
}

export async function requireClientWith(slug: string, page: string): Promise<SwitcherClient> {
  const client = await requireClient(slug);
  if (!showsPage(client.businessModel, page)) redirect(`/c/${client.id}`);
  return client;
}

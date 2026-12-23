import { clientSlugSchema } from "@citeladder/core";
import { activeClientById, type SwitcherClient } from "@citeladder/db";
import { database } from "./db";

export function routeClient(slug: string): Promise<SwitcherClient | undefined> {
  const parsed = clientSlugSchema.safeParse(slug);
  return parsed.success ? activeClientById(database(), parsed.data) : Promise.resolve(undefined);
}

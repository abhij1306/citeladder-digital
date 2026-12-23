import { isDemoClient } from "@citeladder/core";

export function screenMeta(client: { readonly id: string }, meta?: string): string | undefined {
  const parts = [meta, isDemoClient(client.id) ? "Sample data" : undefined].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

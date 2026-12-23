import { DEMO_CLIENT_SLUG } from "@citeladder/core";

export function screenMeta(client: { readonly id: string }, meta?: string): string | undefined {
  const parts = [meta, client.id === DEMO_CLIENT_SLUG ? "Sample data" : undefined].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

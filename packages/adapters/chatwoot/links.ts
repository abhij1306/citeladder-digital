export const CHATWOOT_LINK_LABEL = "Opens Chatwoot";

export type ChatwootTarget =
  | { readonly kind: "conversation"; readonly accountId: number; readonly conversationId: number }
  | { readonly kind: "inbox"; readonly accountId: number; readonly inboxId: number };

function pathOf(target: ChatwootTarget): string {
  switch (target.kind) {
    case "conversation":
      return `/app/accounts/${target.accountId}/conversations/${target.conversationId}`;
    case "inbox":
      return `/app/accounts/${target.accountId}/inbox/${target.inboxId}`;
    default: {
      const unreachable: never = target;
      return unreachable;
    }
  }
}

export function chatwootUrl(baseUrl: string, target: ChatwootTarget): string {
  return new URL(pathOf(target), baseUrl).toString();
}

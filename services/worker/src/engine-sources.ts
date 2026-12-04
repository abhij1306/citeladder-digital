import { chatwoot, chatwootAccount, chatwootHttpFromEnv } from "@citeladder/adapters/chatwoot";
import { memoryLedger, type HttpSettings } from "@citeladder/adapters/kit";
import { listmonk, listmonkHttpFromEnv } from "@citeladder/adapters/listmonk";
import type { MessagingSource, MessagingSources } from "./engines.ts";

export type EngineSettings = HttpSettings & { readonly now: () => Date };

export function messagingSourcesFromEnv(env: NodeJS.ProcessEnv, settings: EngineSettings): MessagingSources {
  const listmonkHttp = listmonkHttpFromEnv(env, settings);
  const chatwootHttp = chatwootHttpFromEnv(env, settings);
  const ledger = memoryLedger();
  return ({ clientId, timeZone }) => {
    const account = chatwootAccount(env, clientId);
    if (account.kind === "invalid") {
      settings.logger.warn("chatwoot skipped: account id is not a positive integer", {
        clientId,
        variable: account.variable,
      });
    }
    const email: MessagingSource[] =
      listmonkHttp === null
        ? []
        : [
            {
              channel: "email",
              pull: (since) =>
                listmonk.pull({ http: listmonkHttp, clientSlug: clientId, timeZone, now: settings.now, ledger }, since),
            },
          ];
    const whatsapp: MessagingSource[] =
      chatwootHttp === null || account.kind !== "set"
        ? []
        : [
            {
              channel: "whatsapp",
              pull: (since) =>
                chatwoot.pull({ http: chatwootHttp, accountId: account.accountId, timeZone, now: settings.now }, since),
            },
          ];
    return [...email, ...whatsapp];
  };
}

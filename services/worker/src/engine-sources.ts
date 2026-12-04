import { chatwoot, chatwootAccount, chatwootHttpFromEnv } from "@citeladder/adapters/chatwoot";
import { memoryLedger, type HttpSettings } from "@citeladder/adapters/kit";
import { listmonk, listmonkHttpFromEnv } from "@citeladder/adapters/listmonk";
import { postiz, postizHttpFromEnv } from "@citeladder/adapters/postiz";
import { twenty, twentyHttpFromEnv } from "@citeladder/adapters/twenty";
import { contactKeyer } from "./contact-key.ts";
import type { CrmSocialSources } from "./crm-social.ts";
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

export function crmSocialSourcesFromEnv(
  env: NodeJS.ProcessEnv,
  settings: EngineSettings & { readonly contactKeySecret: string },
): CrmSocialSources {
  return ({ clientId }) => {
    const twentyHttp = twentyHttpFromEnv(env, { clientSlug: clientId, settings });
    const postizHttp = postizHttpFromEnv(env, { clientSlug: clientId, settings });
    const contactKey = contactKeyer(settings.contactKeySecret, clientId);
    return {
      contacts: twentyHttp === null ? null : () => twenty.pull({ http: twentyHttp, contactKey }, settings.now()),
      social: postizHttp === null ? null : (since) => postiz.pull({ http: postizHttp, now: settings.now }, since),
    };
  };
}

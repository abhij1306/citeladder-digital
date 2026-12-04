import { chatwoot, chatwootAccount, chatwootHttpFromEnv } from "@citeladder/adapters/chatwoot";
import { memoryLedger, type EngineHttp, type HttpSettings } from "@citeladder/adapters/kit";
import { listmonk, listmonkHttpFromEnv } from "@citeladder/adapters/listmonk";
import { listFlows, n8n, n8nHttpFromEnv, type N8nConfig } from "@citeladder/adapters/n8n";
import { postiz, postizHttpFromEnv } from "@citeladder/adapters/postiz";
import { twenty, twentyHttpFromEnv } from "@citeladder/adapters/twenty";
import { contactKeyer } from "./contact-key.ts";
import type { CrmSocialSources, FlowRecord } from "./crm-social.ts";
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

type Configured =
  { readonly kind: "ok"; readonly http: EngineHttp } | { readonly kind: "invalid"; readonly error: unknown };

function configured(build: () => EngineHttp | null): Configured | null {
  try {
    const http = build();
    return http === null ? null : { kind: "ok", http };
  } catch (error) {
    return { kind: "invalid", error };
  }
}

async function* withHttp<T>(target: Configured, pull: (http: EngineHttp) => AsyncIterable<T>): AsyncGenerator<T> {
  if (target.kind === "invalid") throw target.error;
  yield* pull(target.http);
}

async function* n8nRecords(cfg: N8nConfig, since: Date): AsyncGenerator<FlowRecord> {
  for (const flow of await listFlows(cfg)) yield { ...flow, kind: "flow" };
  yield* n8n.pull(cfg, since);
}

export function crmSocialSourcesFromEnv(
  env: NodeJS.ProcessEnv,
  settings: EngineSettings & { readonly contactKeySecret: string },
): CrmSocialSources {
  const n8nHttp = configured(() => n8nHttpFromEnv(env, settings));
  return ({ clientId, timeZone }) => {
    const twentyHttp = configured(() => twentyHttpFromEnv(env, { clientSlug: clientId, settings }));
    const postizHttp = configured(() => postizHttpFromEnv(env, { clientSlug: clientId, settings }));
    const contactKey = contactKeyer(settings.contactKeySecret, clientId);
    return {
      contacts:
        twentyHttp === null
          ? null
          : () => withHttp(twentyHttp, (http) => twenty.pull({ http, contactKey }, settings.now())),
      social:
        postizHttp === null
          ? null
          : (since) => withHttp(postizHttp, (http) => postiz.pull({ http, now: settings.now }, since)),
      flows:
        n8nHttp === null
          ? null
          : (since) =>
              withHttp(n8nHttp, (http) =>
                n8nRecords({ http, clientSlug: clientId, timeZone, now: settings.now }, since),
              ),
    };
  };
}

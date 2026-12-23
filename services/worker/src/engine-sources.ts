import { chatwoot, chatwootAccount, chatwootHttpFromEnv } from "@citeladder/adapters/chatwoot";
import { memoryLedger, type EngineHttp, type HttpSettings } from "@citeladder/adapters/kit";
import { listmonk, listmonkHttpFromEnv } from "@citeladder/adapters/listmonk";
import { listFlows, n8n, n8nHttpFromEnv, type N8nConfig } from "@citeladder/adapters/n8n";
import { postiz, postizHttpFromEnv } from "@citeladder/adapters/postiz";
import { addFormLeads, pullLeads, twenty, twentyHttpFromEnv } from "@citeladder/adapters/twenty";
import { contactKeyer } from "@citeladder/db";
import { configured, type Configured } from "./configured.ts";
import type { CrmSocialSources, FlowRecord } from "./crm-social.ts";
import type { MessagingSource, MessagingSources } from "./engines.ts";

export type EngineSettings = HttpSettings & { readonly now: () => Date };

export function messagingSourcesFromEnv(env: NodeJS.ProcessEnv, settings: EngineSettings): MessagingSources {
  const email = configured(() => listmonkHttpFromEnv(env, settings));
  const whatsapp = configured(() => chatwootHttpFromEnv(env, settings));
  for (const [engine, target] of Object.entries({ listmonk: email, chatwoot: whatsapp })) {
    if (target.kind === "invalid") {
      settings.logger.warn("messaging engine skipped: invalid settings", { engine, reason: target.reason });
    }
  }
  const ledger = memoryLedger();
  return ({ clientId, timeZone }) => {
    const account = chatwootAccount(env, clientId);
    if (account.kind === "invalid") {
      settings.logger.warn("chatwoot skipped: account id is not a positive integer", {
        clientId,
        variable: account.variable,
      });
    }
    const emailSources: MessagingSource[] =
      email.kind !== "ok"
        ? []
        : [
            {
              channel: "email",
              pull: (since) =>
                listmonk.pull({ http: email.value, clientSlug: clientId, timeZone, now: settings.now, ledger }, since),
            },
          ];
    const whatsappSources: MessagingSource[] =
      whatsapp.kind !== "ok" || account.kind !== "set"
        ? []
        : [
            {
              channel: "whatsapp",
              pull: (since) =>
                chatwoot.pull(
                  { http: whatsapp.value, accountId: account.accountId, timeZone, now: settings.now },
                  since,
                ),
            },
          ];
    return [...emailSources, ...whatsappSources];
  };
}

type EngineTarget = Exclude<Configured<EngineHttp>, { kind: "not_configured" }>;

async function* withHttp<T>(target: EngineTarget, pull: (http: EngineHttp) => AsyncIterable<T>): AsyncGenerator<T> {
  if (target.kind === "invalid") throw new Error(target.reason);
  yield* pull(target.value);
}

async function* n8nRecords(cfg: N8nConfig, since: Date): AsyncGenerator<FlowRecord> {
  yield { kind: "flows", flows: await listFlows(cfg) };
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
        twentyHttp.kind === "not_configured"
          ? null
          : () => withHttp(twentyHttp, (http) => twenty.pull({ http, contactKey }, settings.now())),
      social:
        postizHttp.kind === "not_configured"
          ? null
          : (since) => withHttp(postizHttp, (http) => postiz.pull({ http, now: settings.now }, since)),
      flows:
        n8nHttp.kind === "not_configured"
          ? null
          : (since) =>
              withHttp(n8nHttp, (http) =>
                n8nRecords({ http, clientSlug: clientId, timeZone, now: settings.now }, since),
              ),
      leads:
        twentyHttp.kind === "not_configured"
          ? null
          : () =>
              twentyHttp.kind === "invalid"
                ? Promise.reject(new Error(twentyHttp.reason))
                : pullLeads({ http: twentyHttp.value, contactKey }),
      formLeads:
        twentyHttp.kind === "not_configured"
          ? null
          : (leads) =>
              twentyHttp.kind === "invalid"
                ? Promise.reject(new Error(twentyHttp.reason))
                : addFormLeads({ http: twentyHttp.value, contactKey }, leads),
    };
  };
}

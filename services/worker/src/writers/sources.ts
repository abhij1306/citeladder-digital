import { amazonSpCredentialsFromEnv, openAmazonSp } from "@citeladder/adapters/amazon-sp";
import { assetStoreFromEnv } from "@citeladder/adapters/asset-store";
import { citeladderHttpFromEnv, visibilityRun } from "@citeladder/adapters/citeladder";
import { competitorAdSourcesFromEnv } from "@citeladder/adapters/competitor-ads";
import type { EngineHttp } from "@citeladder/adapters/kit";
import { loadServiceKeys, withServiceKeys, type Database, type SecretBox } from "@citeladder/db";
import type { EngineSettings } from "../engine-sources.ts";
import type { WriterSources } from "../jobs.ts";
import { connectionProbeFromEnv } from "./connection-probes.ts";
import type { AmazonSpConnect } from "./amazon-sp.ts";
import { competitorImageSaver } from "./competitor-images.ts";
import type { ConnectionProbe } from "./connections.ts";
import type { VisibilityReader } from "./visibility.ts";

function citeladderReader(env: NodeJS.ProcessEnv, settings: EngineSettings): VisibilityReader | null {
  let http: EngineHttp | null;
  try {
    http = citeladderHttpFromEnv(env, settings);
  } catch (error) {
    settings.logger.error("CiteLadder visibility off: invalid settings", { error: String(error) });
    return null;
  }
  if (http === null) return null;
  const configured = http;
  return ({ projectId, week }) => visibilityRun({ http: configured, projectId }, week);
}

export function amazonSpConnectFromEnv(env: NodeJS.ProcessEnv, settings: EngineSettings): AmazonSpConnect {
  return ({ clientId, sellerId }) => {
    const credentials = amazonSpCredentialsFromEnv(env, clientId);
    return credentials === null ? null : () => openAmazonSp(credentials, { sellerId, settings });
  };
}

export const FIXTURE_CLIENT = "fixture data: the demo client keeps its seeded connection states";

function skippingFixtures(probe: ConnectionProbe, fixtureClient: (clientId: string) => boolean): ConnectionProbe {
  return (target) =>
    fixtureClient(target.clientId) ? Promise.resolve({ kind: "unchecked", reason: FIXTURE_CLIENT }) : probe(target);
}

export function writerSourcesFromEnv(
  env: NodeJS.ProcessEnv,
  deps: {
    readonly db: Database;
    readonly box: SecretBox | null;
    readonly settings: EngineSettings;
    readonly contactKeySecret: string;
    readonly fixtureClient: (clientId: string) => boolean;
  },
): WriterSources {
  return {
    connectionProbe: skippingFixtures(connectionProbeFromEnv(env, deps), deps.fixtureClient),
    citeladder: citeladderReader(env, deps.settings),
    competitorPulls: async () => {
      if (deps.box === null) return competitorAdSourcesFromEnv(env, deps.settings).pulls;
      const { values, unreadable } = await loadServiceKeys(deps.db, deps.box);
      if (unreadable.length > 0) {
        deps.settings.logger.error("stored service keys cannot be decrypted with APP_ENCRYPTION_KEY", {
          names: unreadable.join(","),
        });
      }
      return competitorAdSourcesFromEnv(withServiceKeys(env, values), deps.settings).pulls;
    },
    saveCompetitorImage: competitorImageSaver({
      store: assetStoreFromEnv(env, deps.settings.fetch),
      fetch: deps.settings.fetch,
    }),
    amazonSp: amazonSpConnectFromEnv(env, deps.settings),
  };
}

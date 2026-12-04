import type { HttpSettings } from "../kit/index.ts";
import { metaAdLibraryConfigFromEnv, metaAdLibrarySource } from "./meta-ad-library.ts";
import { licensedProviderSource, manualSource, type ManualSource, type PullSource } from "./source.ts";

export * from "./meta-ad-library.ts";
export * from "./source.ts";

export type CompetitorAdSources = {
  readonly manual: ManualSource;
  readonly pulls: readonly PullSource[];
};

export function competitorAdSourcesFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): CompetitorAdSources {
  return {
    manual: manualSource,
    pulls: [metaAdLibrarySource(metaAdLibraryConfigFromEnv(env, settings)), licensedProviderSource()],
  };
}

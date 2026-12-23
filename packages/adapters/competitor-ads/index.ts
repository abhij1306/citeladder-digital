import type { HttpSettings } from "../kit/index.ts";
import { metaAdLibraryConfigFromEnv, metaAdLibrarySource } from "./meta-ad-library.ts";
import { searchApiConfigFromEnv, searchApiSource } from "./searchapi.ts";
import { disabledSource, manualSource, type ManualSource, type PullSource } from "./source.ts";

export * from "./meta-ad-library.ts";
export * from "./searchapi.ts";
export * from "./source.ts";

export type CompetitorAdSources = {
  readonly manual: ManualSource;
  readonly pulls: readonly PullSource[];
};

export const PROVIDER_REPLACES_META = "SearchApi reads the same library, so Meta's own feed is not pulled as well";

export function competitorAdSourcesFromEnv(env: NodeJS.ProcessEnv, settings: HttpSettings): CompetitorAdSources {
  const provider = searchApiSource(searchApiConfigFromEnv(env, settings));
  const meta =
    provider.state.kind === "enabled"
      ? disabledSource("meta_api", PROVIDER_REPLACES_META)
      : metaAdLibrarySource(metaAdLibraryConfigFromEnv(env, settings));
  return { manual: manualSource, pulls: [meta, provider] };
}

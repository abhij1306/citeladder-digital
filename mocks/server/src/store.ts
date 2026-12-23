import { generateDemo } from "../../fixtures/generate.ts";
import { generateMarketplaceDemo } from "../../fixtures/marketplaces.ts";
import { amazonAdsFromDemo } from "./amazon-ads-data.ts";
import { amazonSpFromDemo } from "./amazon-sp-data.ts";
import { emptyDataset, loadSeedDataset, type MockDataset } from "./dataset.ts";

export type WriteRecord = {
  readonly at: string;
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
};

export type WriteInput = Omit<WriteRecord, "at">;

export type Fault = { readonly prefix: string; readonly status: 429 | 500 | 503; readonly times: number };

export type Scenario = { readonly dataset: string; readonly faults: readonly Fault[] };

export type DatasetSource = () => MockDataset;

export type ShopifyWebhook = {
  readonly id: string;
  readonly topic: string;
  readonly address: string;
  readonly createdAt: string;
  readonly apiVersion: string;
};

export type EngineContact = { readonly id: string; readonly name: string; readonly phoneNumber: string };

export type AdImage = { readonly hash: string; readonly bytes: number };

export type AdVideo = {
  readonly id: string;
  readonly name: string;
  readonly bytes: number;
  readonly outcome: "ready" | "error";
  readonly readsLeft: number;
};

export type MockState = {
  readonly data: MockDataset;
  readonly webhooks: readonly ShopifyWebhook[];
  readonly engineContacts: readonly EngineContact[];
  readonly adImages: readonly AdImage[];
  readonly adVideos: readonly AdVideo[];
};

export type StoreOptions = {
  readonly clock?: () => Date;
  readonly datasets?: ReadonlyMap<string, DatasetSource>;
  readonly scenarios?: ReadonlyMap<string, Scenario>;
  readonly scenario?: string;
};

export type MockStore = {
  readonly now: () => Date;
  readonly record: (input: WriteInput) => WriteRecord;
  readonly writes: () => readonly WriteRecord[];
  readonly state: () => MockState;
  readonly update: (change: (state: MockState) => MockState) => void;
  readonly nextId: () => string;
  readonly takeFault: (path: string) => Fault | undefined;
  readonly loadScenario: (name: string) => boolean;
};

export const PLATFORM_PREFIXES = [
  "/shopify",
  "/google-ads",
  "/meta",
  "/ga4",
  "/citeladder",
  "/flipkart",
  "/amazon-sp",
  "/amazon-ads",
] as const;

const FIRST_ID = 900_000_001;

function builtInScenarios(): ReadonlyMap<string, Scenario> {
  return new Map<string, Scenario>([
    ["default", { dataset: "seed", faults: [] }],
    ["empty", { dataset: "empty", faults: [] }],
    ["throttled", { dataset: "seed", faults: PLATFORM_PREFIXES.map((prefix) => ({ prefix, status: 429, times: 1 })) }],
    ["demo", { dataset: "demo", faults: [] }],
  ]);
}

function builtInDatasets(): ReadonlyMap<string, DatasetSource> {
  let seed: MockDataset | undefined;
  const loadSeed = () => {
    seed ??= loadSeedDataset();
    return seed;
  };
  let demo: MockDataset | undefined;
  const loadDemo = () => {
    if (demo !== undefined) return demo;
    const marketplaces = generateMarketplaceDemo();
    demo = {
      ...generateDemo().dataset,
      amazonSp: amazonSpFromDemo(marketplaces),
      amazonAds: amazonAdsFromDemo(marketplaces),
    };
    return demo;
  };
  return new Map<string, DatasetSource>([
    ["seed", loadSeed],
    ["empty", () => emptyDataset(loadSeed())],
    ["demo", loadDemo],
  ]);
}

export function createStore(options: StoreOptions = {}): MockStore {
  const clock = options.clock ?? (() => new Date());
  const datasets = new Map([...builtInDatasets(), ...(options.datasets ?? [])]);
  const scenarios = new Map([...builtInScenarios(), ...(options.scenarios ?? [])]);
  const initialScenario = options.scenario ?? "default";
  const initial = scenarios.get(initialScenario);
  if (initial === undefined || !datasets.has(initial.dataset)) throw new Error(`unknown scenario ${initialScenario}`);

  let writes: readonly WriteRecord[] = [];
  let counter = FIRST_ID;
  let current = initialScenario;
  let faults: readonly Fault[] = [];
  let state: MockState | undefined;

  const load = (name: string): MockState | undefined => {
    const scenario = scenarios.get(name);
    const source = scenario === undefined ? undefined : datasets.get(scenario.dataset);
    if (scenario === undefined || source === undefined) return undefined;
    current = name;
    faults = scenario.faults;
    writes = [];
    counter = FIRST_ID;
    state = { data: source(), webhooks: [], engineContacts: [], adImages: [], adVideos: [] };
    return state;
  };

  const currentState = (): MockState => {
    const loaded = state ?? load(current);
    if (loaded === undefined) throw new Error(`unknown scenario ${current}`);
    return loaded;
  };

  return {
    now: clock,
    record: (input) => {
      const entry = { ...input, at: clock().toISOString() };
      writes = [...writes, entry];
      return entry;
    },
    writes: () => writes,
    state: currentState,
    update: (change) => {
      state = change(currentState());
    },
    nextId: () => {
      counter += 1;
      return String(counter);
    },
    takeFault: (path) => {
      currentState();
      const index = faults.findIndex((fault) => fault.times > 0 && path.startsWith(fault.prefix));
      const fault = faults[index];
      if (fault === undefined) return undefined;
      faults = faults.map((entry, at) => (at === index ? { ...entry, times: entry.times - 1 } : entry));
      return fault;
    },
    loadScenario: (name) => load(name) !== undefined,
  };
}

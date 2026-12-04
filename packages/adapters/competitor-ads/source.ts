import {
  manualCaptureSchema,
  type CompetitorAdSourceKind,
  type ManualCapture,
  type PulledCompetitorAd,
} from "@citeladder/core";

export type SourceState = { readonly kind: "enabled" } | { readonly kind: "disabled"; readonly reason: string };

export type CompetitorRef = { readonly id: string; readonly name: string; readonly fbPageId: string | null };

export type PullWindow = { readonly since: string; readonly now: Date; readonly timeZone: string };

export type PullResult =
  | { readonly kind: "pulled"; readonly ads: readonly PulledCompetitorAd[]; readonly copyDropped: number }
  | { readonly kind: "skipped"; readonly reason: string };

export type ManualParse =
  | { readonly kind: "parsed"; readonly capture: ManualCapture }
  | { readonly kind: "invalid"; readonly fields: readonly string[] };

export type ManualSource = { readonly kind: "manual"; readonly parse: (input: unknown) => ManualParse };

export type PullSource = {
  readonly kind: Exclude<CompetitorAdSourceKind, "manual">;
  readonly state: SourceState;
  readonly pull: (competitor: CompetitorRef, window: PullWindow) => Promise<PullResult>;
};

export type CompetitorAdSource = ManualSource | PullSource;

export const manualSource: ManualSource = {
  kind: "manual",
  parse: (input) => {
    const parsed = manualCaptureSchema.safeParse(input);
    if (parsed.success) return { kind: "parsed", capture: parsed.data };
    const fields = parsed.error.issues.map((issue) => issue.path[0]).filter((key) => typeof key === "string");
    return { kind: "invalid", fields: [...new Set(fields)] };
  },
};

export function disabledSource(kind: PullSource["kind"], reason: string): PullSource {
  return {
    kind,
    state: { kind: "disabled", reason },
    pull: () => Promise.resolve({ kind: "skipped", reason }),
  };
}

export const LICENSED_PROVIDER_OFF =
  "No licensed ad-intelligence provider is connected; the provider stays a stub until one is chosen after a trial";

export function licensedProviderSource(): PullSource {
  return disabledSource("provider", LICENSED_PROVIDER_OFF);
}

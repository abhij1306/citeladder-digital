import type { AirbyteSource } from "@citeladder/mocks-server/airbyte";

export const INGEST_TARGETS = ["shopify", "ads"] as const;
export type IngestTarget = (typeof INGEST_TARGETS)[number];

export const TARGET_SOURCES: Readonly<Record<IngestTarget, readonly AirbyteSource[]>> = {
  shopify: ["shopify"],
  ads: ["facebook_marketing", "google_ads"],
};

export type IngestRequest = { readonly clientId: string; readonly target: IngestTarget };

export type IngestResult =
  | { readonly kind: "loaded"; readonly streams: Readonly<Record<string, number>> }
  | { readonly kind: "synced"; readonly jobIds: readonly string[] }
  | { readonly kind: "skipped"; readonly reason: string };

export type Ingestor = {
  readonly ingest: (request: IngestRequest) => Promise<IngestResult>;
};

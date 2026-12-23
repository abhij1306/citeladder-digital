import { LIMITS, type AssetContentType, type ConnectedGenerator } from "@citeladder/core";
import type { Fetch } from "@citeladder/core/http";

export type Candidate = { readonly body: Uint8Array; readonly contentType: AssetContentType };
export type GenerateRequest = {
  readonly prompt: string;
  readonly count: number;
  readonly startImage: Candidate | null;
};

export type MediaGenerator = {
  readonly kind: ConnectedGenerator["kind"];
  readonly model: string;
  readonly generate: (request: GenerateRequest) => Promise<readonly Candidate[]>;
};

export type GeneratorDeps = {
  readonly secret: string;
  readonly fetch: Fetch;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly now: () => number;
};

export class GeneratorError extends Error {
  readonly shown: string | null;
  constructor(message: string, shown: string | null = null) {
    super(message);
    this.name = "GeneratorError";
    this.shown = shown;
  }
}

export function candidateOf(body: Uint8Array, contentType: AssetContentType): Candidate {
  if (body.byteLength === 0 || body.byteLength > LIMITS.adAssetBytes) {
    throw new GeneratorError(`the generator returned an asset of ${body.byteLength} bytes`);
  }
  return { body, contentType };
}

import type { z } from "zod";
import type { RawRecord } from "../raw.ts";

export type PulledRecords = { readonly stream: string; readonly records: readonly RawRecord[] };
export type PulledPage<S> = {
  readonly pulled: readonly PulledRecords[];
  readonly state: S;
  readonly done: boolean;
};

export type StreamPull = {
  readonly name: string;
  readonly begin: (previous: unknown) => object;
  readonly page: (state: unknown) => Promise<PulledPage<object>>;
  readonly resume: (state: unknown) => void;
};

export function definePull<S extends object>(input: {
  readonly name: string;
  readonly state: z.ZodType<S>;
  readonly begin: (previous: S | null) => S;
  readonly page: (state: S) => Promise<PulledPage<S>>;
  readonly resume?: (state: S) => void;
}): StreamPull {
  return {
    name: input.name,
    begin: (previous) => input.begin(input.state.safeParse(previous).data ?? null),
    page: (state) => input.page(input.state.parse(state)),
    resume: (state) => input.resume?.(input.state.parse(state)),
  };
}

export function smaller(size: number): number {
  return Math.max(1, Math.floor(size / 2));
}

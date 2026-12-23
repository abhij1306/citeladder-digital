import { z } from "zod";
import { EngineHttpError } from "../kit/index.ts";

const THROTTLE_CODES: ReadonlySet<number> = new Set([4, 17, 32, 613, 80_000, 80_003, 80_004, 80_014]);
const AD_CREATION_CAP_SUBCODE = 1_487_225;
const NOTE_CHARS = 300;

const errorSchema = z.object({
  error: z.object({ code: z.number().int(), error_subcode: z.number().int().optional() }),
});

export type Refusal =
  | { readonly kind: "rejected"; readonly note: string }
  | { readonly kind: "throttled"; readonly note: string }
  | { readonly kind: "unknown" };

function metaError(body: string) {
  try {
    return errorSchema.safeParse(JSON.parse(body)).data?.error;
  } catch {
    return undefined;
  }
}

export function refusalOf(error: unknown): Refusal {
  if (!(error instanceof EngineHttpError)) return { kind: "unknown" };
  const note = `Meta answered ${error.status}: ${error.body.slice(0, NOTE_CHARS)}`;
  const known = metaError(error.body);
  if (known?.error_subcode === AD_CREATION_CAP_SUBCODE) {
    return { kind: "rejected", note: `the ad account reached Meta's cap on new ads. ${note}` };
  }
  if (error.status === 429 || (known !== undefined && THROTTLE_CODES.has(known.code))) {
    return { kind: "throttled", note };
  }
  return error.status >= 400 && error.status < 500 ? { kind: "rejected", note } : { kind: "unknown" };
}

import type { Fetch, WriteResult } from "@citeladder/adapters/kit";
import { createSegment, twentyHttpFromEnv, type SegmentFilter } from "@citeladder/adapters/twenty";
import type { Logger } from "@citeladder/core";
import { recordSegment, type Database } from "@citeladder/db";
import type { NewSegment } from "./segment-writes-schema";

export function segmentFilters(segment: NewSegment): SegmentFilter[] {
  switch (segment.who) {
    case "email":
      return [{ field: "emailOptIn", subField: null, operand: "IS", value: "true" }];
    case "whatsapp":
      return [{ field: "whatsappOptIn", subField: null, operand: "IS", value: "true" }];
    case "city":
      return [{ field: "city", subField: null, operand: "IS", value: segment.city }];
    default: {
      const unreachable: never = segment;
      return unreachable;
    }
  }
}

export type SegmentOutcome = WriteResult | { readonly kind: "not_connected" } | { readonly kind: "failed" };

export type SegmentDeps = {
  readonly env: NodeJS.ProcessEnv;
  readonly fetch: Fetch;
  readonly logger: Logger;
  readonly db: Database;
};

function refuseContactKey(): string {
  throw new Error("contact keys are computed by the worker, never by the Console");
}

export async function writeSegment(
  deps: SegmentDeps,
  request: { readonly clientId: string; readonly segment: NewSegment },
): Promise<SegmentOutcome> {
  const http = twentyHttpFromEnv(deps.env, { clientSlug: request.clientId, settings: deps });
  if (http === null) return { kind: "not_connected" };
  const filters = segmentFilters(request.segment);
  try {
    const result = await createSegment(
      { http, contactKey: refuseContactKey },
      { name: request.segment.name, filters, idempotencyKey: request.segment.key },
    );
    if (result.kind === "applied" || result.kind === "unchanged") {
      await recordSegment(deps.db, {
        clientId: request.clientId,
        segment: { segmentId: result.ref, name: request.segment.name, rule: { kind: "filters", filters } },
      });
    }
    return result;
  } catch (error) {
    deps.logger.error("twenty segment write failed", {
      clientId: request.clientId,
      error: error instanceof Error ? error.message : String(error),
    });
    return { kind: "failed" };
  }
}

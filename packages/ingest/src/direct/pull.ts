import { LIMITS, localDate, testPassed, type DirectSource } from "@citeladder/core";
import {
  directSource,
  holdsLease,
  loadCursor,
  releaseLease,
  saveCursor,
  takeLease,
  type LeaseRef,
  type SourceRef,
} from "@citeladder/db";
import { appendRawVersions } from "../raw.ts";
import { loadAccess, type DirectDeps, type SourceAccess } from "./access.ts";
import { googleClient, googleStreams } from "./google.ts";
import { SourceBusyError } from "./http.ts";
import { metaClient, metaStreams } from "./meta.ts";
import { shopifyClient, shopifyStreams } from "./shopify.ts";
import type { PulledPage, StreamPull } from "./stream.ts";

export type PullOutcome =
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "done"; readonly added: number }
  | { readonly kind: "more"; readonly added: number; readonly waitMs: number };

function streamsFor(
  deps: DirectDeps,
  input: { readonly access: SourceAccess; readonly timeZone: string },
): readonly StreamPull[] {
  const { access } = input;
  const today = localDate(deps.now(), input.timeZone);
  switch (access.source) {
    case "shopify":
      return shopifyStreams(shopifyClient(access, deps), deps.now);
    case "facebook_marketing":
      return metaStreams(metaClient(access, deps), { accountId: access.accountId, today });
    case "google_ads":
      return googleStreams(googleClient(access, deps), { today });
    default: {
      const unreachable: never = access;
      return unreachable;
    }
  }
}

class LeaseLostError extends Error {
  constructor(source: DirectSource) {
    super(`another pull of ${source} took over`);
    this.name = "LeaseLostError";
  }
}

async function savePage(
  deps: DirectDeps,
  input: {
    readonly lease: LeaseRef;
    readonly runId: string;
    readonly stream: string;
    readonly page: PulledPage<object>;
  },
): Promise<number> {
  const { lease, runId, stream, page } = input;
  const { clientId, source } = lease;
  return deps.db.transaction(async (tx) => {
    if (!(await holdsLease(tx, lease))) throw new LeaseLostError(source);
    const extractedAt = new Date();
    let added = 0;
    for (const { stream: rawStream, records } of page.pulled) {
      const target = { slug: clientId, name: { source, stream: rawStream }, extractedAt };
      added += await appendRawVersions(tx, target, records);
    }
    await saveCursor(tx, { clientId, source, stream, state: page.state, added, runId, done: page.done });
    return added;
  });
}

async function pullStream(
  deps: DirectDeps,
  input: {
    readonly lease: LeaseRef;
    readonly stream: StreamPull;
    readonly runId: string;
    readonly deadline: number;
    readonly onAdded: (added: number) => void;
  },
): Promise<boolean> {
  const { lease, stream, runId, deadline } = input;
  const cursor = await loadCursor(deps.db, { ...lease, stream: stream.name });
  const resumed = cursor !== null && cursor.runId === runId;
  if (resumed) stream.resume(cursor.state);
  if (resumed && cursor.done) return true;
  let state = resumed ? cursor.state : stream.begin(cursor?.state ?? null);
  while (Date.now() < deadline) {
    const page = await stream.page(state);
    input.onAdded(await savePage(deps, { lease, runId, stream: stream.name, page }));
    if (page.done) return true;
    state = page.state;
  }
  return false;
}

async function pullSlice(
  deps: DirectDeps,
  input: {
    readonly lease: LeaseRef;
    readonly streams: readonly StreamPull[];
    readonly runId: string;
    readonly onAdded: (added: number) => void;
  },
): Promise<boolean> {
  const deadline = Date.now() + LIMITS.directPullSliceMs;
  for (const stream of input.streams) {
    if (!(await pullStream(deps, { ...input, stream, deadline }))) return false;
  }
  return true;
}

export async function pullDirectSource(
  deps: DirectDeps,
  input: SourceRef & {
    readonly holder: string;
    readonly timeZone: string;
    readonly onAdded?: (added: number) => void;
  },
): Promise<PullOutcome> {
  const row = await directSource(deps.db, input);
  if (row === null) return { kind: "skipped", reason: "not connected" };
  if (row.test === null || !testPassed(row.test)) {
    return { kind: "skipped", reason: "the credentials have not passed the test" };
  }
  const lease: LeaseRef = { clientId: input.clientId, source: input.source, holder: input.holder };
  const taken = await takeLease(deps.db, { ...lease, credentialsSetAt: row.credentialsSetAt });
  if (taken === null) return { kind: "skipped", reason: "another pull is running" };
  let added = 0;
  const onAdded = (count: number) => {
    added += count;
    input.onAdded?.(count);
  };
  try {
    const access = await loadAccess(deps, row);
    const streams = streamsFor(deps, { access, timeZone: input.timeZone });
    const finished = await pullSlice(deps, { lease, streams, runId: taken.runId, onAdded });
    await releaseLease(
      deps.db,
      lease,
      finished ? { kind: "done", at: deps.now() } : { kind: "more", note: null, waitMs: 0 },
    );
    return finished ? { kind: "done", added } : { kind: "more", added, waitMs: 0 };
  } catch (error) {
    if (error instanceof LeaseLostError) return { kind: "skipped", reason: error.message };
    if (error instanceof SourceBusyError) {
      const waitMs = Math.min(error.retryAfterMs, LIMITS.directPullWaitMs);
      await releaseLease(deps.db, lease, { kind: "more", note: error.message, waitMs });
      return { kind: "more", added, waitMs };
    }
    await releaseLease(deps.db, lease, {
      kind: "failed",
      note: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}

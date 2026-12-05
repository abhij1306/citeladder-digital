import type { ConnectionKind, ConnectionState } from "@citeladder/core";
import { connectionsToCheck, recordConnectionCheck, type Database } from "@citeladder/db";

export type ConnectionTarget = {
  readonly clientId: string;
  readonly kind: ConnectionKind;
  readonly externalRef: string;
  readonly timeZone: string;
};

export type ProbeResult =
  | { readonly kind: "ok"; readonly detail: string }
  | { readonly kind: "fresh"; readonly detail: string; readonly dataAt: Date }
  | { readonly kind: "unchecked"; readonly reason: string }
  | { readonly kind: "down"; readonly reason: string }
  | { readonly kind: "not_configured"; readonly reason: string };

export type ConnectionProbe = (target: ConnectionTarget) => Promise<ProbeResult>;

export const NO_PROBE: ConnectionProbe = () =>
  Promise.resolve({ kind: "not_configured", reason: "Not configured: no connection checks in this process" });

type Outcome =
  | {
      readonly kind: "write";
      readonly state: ConnectionState;
      readonly syncedAt: Date | null;
      readonly error: string | null;
    }
  | { readonly kind: "leave" };

function outcomeOf(result: ProbeResult, now: Date): Outcome {
  switch (result.kind) {
    case "ok":
      return { kind: "write", state: "healthy", syncedAt: now, error: null };
    case "fresh":
      return { kind: "write", state: "healthy", syncedAt: result.dataAt, error: null };
    case "down":
      return { kind: "write", state: "attention", syncedAt: null, error: result.reason };
    case "not_configured":
      return { kind: "write", state: "off", syncedAt: null, error: result.reason };
    case "unchecked":
      return { kind: "leave" };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

async function probeSafely(probe: ConnectionProbe, target: ConnectionTarget): Promise<ProbeResult> {
  try {
    return await probe(target);
  } catch (error) {
    return { kind: "down", reason: error instanceof Error ? error.message : String(error) };
  }
}

export type ConnectionCounts = Readonly<Record<ConnectionState | "unchecked", number>>;

export async function checkConnections(
  deps: { readonly db: Database; readonly probe: ConnectionProbe; readonly now: () => Date },
  clientId: string,
): Promise<ConnectionCounts> {
  const rows = await connectionsToCheck(deps.db, clientId);
  const outcomes = await Promise.all(
    rows.map(async (row) => {
      const outcome = outcomeOf(await probeSafely(deps.probe, { ...row, clientId }), deps.now());
      if (outcome.kind === "leave") return "unchecked";
      await recordConnectionCheck(deps.db, { clientId, id: row.id, ...outcome });
      return outcome.state;
    }),
  );
  const count = (state: ConnectionState | "unchecked") => outcomes.filter((outcome) => outcome === state).length;
  return { healthy: count("healthy"), attention: count("attention"), off: count("off"), unchecked: count("unchecked") };
}

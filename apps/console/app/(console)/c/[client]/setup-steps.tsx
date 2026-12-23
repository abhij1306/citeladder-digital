import type { BusinessModel } from "@citeladder/core";
import { clientConnections, directSourcesOf, sourceRecords } from "@citeladder/db";
import type { ReactNode } from "react";
import { SetupCard } from "@/components/sources/setup-card";
import { requireUser } from "@/lib/auth/viewer";
import { database } from "@/lib/db";
import { setupFor, type Setup } from "@/lib/source-view";

type StepsProps = Readonly<{ clientId: string; model: BusinessModel; timeZone: string }>;

async function openSetup({ clientId, model, timeZone }: StepsProps): Promise<Setup | null> {
  const db = database();
  const [connections, direct] = await Promise.all([clientConnections(db, clientId), directSourcesOf(db, clientId)]);
  const facts = { connections: connections.rows, direct, timeZone };
  if (setupFor(model, { ...facts, records: new Map() }).ready) return null;
  return setupFor(model, { ...facts, records: await sourceRecords(db, clientId) });
}

export async function RemainingSteps(props: StepsProps) {
  const { user } = await requireUser();
  if (user.role !== "admin") return null;
  const setup = await openSetup(props);
  return setup === null ? null : <SetupCard clientId={props.clientId} setup={setup} admin />;
}

export async function FirstSteps({ children, ...props }: StepsProps & Readonly<{ children: ReactNode }>) {
  const [viewer, setup] = await Promise.all([requireUser(), openSetup(props)]);
  if (setup === null) return children;
  return <SetupCard clientId={props.clientId} setup={setup} admin={viewer.user.role === "admin"} />;
}

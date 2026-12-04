import { blankToNull } from "@citeladder/adapters/kit";
import { workflowCanvasUrl } from "@citeladder/adapters/n8n";
import { localDate } from "@citeladder/core";
import { flowByRef, stepTotals } from "@citeladder/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { monthWindow } from "@/lib/campaigns";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { flowRefFromSegment, flowSteps } from "@/lib/flows";
import { FlowScreen } from "./flow-screen";

export const metadata: Metadata = { title: "Flow" };

export default async function FlowPage({ params }: Readonly<PageProps<"/c/[client]/flows/[flow]">>) {
  const { client: slug, flow: segment } = await params;
  const ref = flowRefFromSegment(segment);
  const client = await requireClient(slug);
  const window = monthWindow(undefined, { today: localDate(new Date(), client.timezone), timeZone: client.timezone });
  const db = database();
  const [flow, steps] = await Promise.all([
    flowByRef(db, { clientId: client.id, flowRef: ref }),
    stepTotals(db, { clientId: client.id, range: window.range, flowRef: ref }),
  ]);
  if (flow === undefined) notFound();
  const n8nBase = blankToNull(process.env["N8N_BASE_URL"]);
  return (
    <FlowScreen
      key={flow.flowRef}
      client={{ id: client.id, name: client.name }}
      flow={{
        ref: flow.flowRef,
        name: flow.name,
        active: flow.active,
        params: flow.params ?? {},
        canvas: n8nBase === null ? null : workflowCanvasUrl(n8nBase, flow.workflowId),
      }}
      steps={flowSteps(flow, steps)}
      periodLabel={window.label}
    />
  );
}

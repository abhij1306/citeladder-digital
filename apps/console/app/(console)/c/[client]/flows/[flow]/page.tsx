import { workflowCanvasUrl } from "@citeladder/adapters/n8n";
import { localDate } from "@citeladder/core";
import { flowByRef, stepTotals } from "@citeladder/db";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { engineLinkBase } from "@/lib/engine-links";
import { insightWindow } from "@/lib/insights";
import { single } from "@/lib/search-params";
import { requireClientWith } from "@/lib/clients";
import { database } from "@/lib/db";
import { flowRefFromSegment, flowSteps } from "@/lib/flows";
import { FlowScreen } from "./flow-screen";

export const metadata: Metadata = { title: "Flow" };

export default async function FlowPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/flows/[flow]">>) {
  const [{ client: slug, flow: segment }, query] = await Promise.all([params, searchParams]);
  const ref = flowRefFromSegment(segment);
  const client = await requireClientWith(slug, "flows");
  const today = localDate(new Date(), client.timezone);
  const window = insightWindow(single(query["period"]), { today, timeZone: client.timezone });
  const db = database();
  const [flow, steps] = await Promise.all([
    flowByRef(db, { clientId: client.id, flowRef: ref }),
    stepTotals(db, { clientId: client.id, range: window.period, flowRef: ref }),
  ]);
  if (flow === undefined) notFound();
  const n8nBase = engineLinkBase(process.env, "N8N");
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
      period={{ window, today }}
    />
  );
}

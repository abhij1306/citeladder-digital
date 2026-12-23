import { addDays, DEMO_CLIENT_SLUG, LEAD_GOAL, localDate, STORE_GOAL, type PeriodRange } from "@citeladder/core";
import { conversionData } from "@citeladder/db";
import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/clients";
import { conversionView } from "@/lib/conversion";
import { database } from "@/lib/db";
import { insightWindow } from "@/lib/insights";
import { single } from "@/lib/search-params";
import { Funnel } from "./funnel";

export const metadata: Metadata = { title: "Conversion" };

function daysIn(period: PeriodRange): number {
  return Math.round((Date.parse(addDays(period.to, 1)) - Date.parse(period.from)) / 86_400_000);
}

function NoVisits({ clientId, connected }: Readonly<{ clientId: string; connected: boolean }>) {
  return (
    <Card>
      <EmptyState
        title={connected ? "No visits in this period" : "Google Analytics is not connected"}
        action={
          connected ? undefined : (
            <Button asChild variant="primary">
              <Link href={`/c/${clientId}/settings`}>Open Connections and agents</Link>
            </Button>
          )
        }
      >
        {connected
          ? "Visits arrive from GA4 each morning at 04:30, up to the day before. The first pull reads the last 90 days."
          : "This page shows where visits drop off before a purchase or an enquiry. It fills in after the first GA4 pull."}
      </EmptyState>
    </Card>
  );
}

export default async function ConversionPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/conversion">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const window = insightWindow(single(query["period"]), {
    today: localDate(new Date(), client.timezone),
    timeZone: client.timezone,
  });
  const goal = client.businessModel === "lead_gen" ? LEAD_GOAL : STORE_GOAL;
  const data = await conversionData(database(), {
    clientId: client.id,
    timeZone: client.timezone,
    period: window.period,
    goal: goal.event,
  });
  const filled = data.coverage !== null;
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Conversion"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Run" }]}
          meta={filled ? `${window.label}${sample}` : undefined}
        />
      }
    >
      {filled ? (
        <Funnel
          view={conversionView(data, { goal, periodDays: daysIn(window.period) })}
          window={window.label}
          pageCount={data.pageCount}
          noun={goal.noun}
        />
      ) : (
        <NoVisits clientId={client.id} connected={data.connected} />
      )}
    </PageFrame>
  );
}

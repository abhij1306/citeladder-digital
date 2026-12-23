import { newCampaignUrl } from "@citeladder/adapters/listmonk";
import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { adDataThrough, homeData } from "@citeladder/db";
import {
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  KpiRow,
  PageFrame,
  PageHeader,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { engineLinks } from "@/lib/engine-links";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { homeView, type HomeView, type KpiView } from "@/lib/home";
import { comparedPeriod, insightWindow, type InsightWindow } from "@/lib/insights";
import { NewCampaignMenu } from "./campaigns/campaign-actions";
import { ReviewCard, RunningCard } from "./home-cards";
import { LeadHome } from "./lead-home";
import { FirstSteps, RemainingSteps } from "./setup-steps";
import { RunSkillLink } from "@/components/run-skill-link";
import { ChannelFilter } from "@/components/channel-filter";
import { PeriodFilter } from "@/components/period-filter";
import { channelScope } from "@/lib/channel-scope";
import { channelKpis, channelParam, isMarketplace } from "@/lib/marketplaces";
import { single } from "@/lib/search-params";

export const metadata: Metadata = { title: "Home" };

const CHANNEL_HEADS = ["Spend", "Reach or sent", "Clicks", "Orders", "Revenue", "Return"];

function ChannelCard({ view, window }: Readonly<{ view: HomeView; window: InsightWindow }>) {
  return (
    <Card aria-labelledby="home-channels">
      <CardHeader titleId="home-channels" title="By channel" meta={`${window.name} · last-click on UTM or coupon`} />
      <CardFlush>
        <Table minWidth={880} label="Channel figures">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Channel</TableHead>
              {CHANNEL_HEADS.map((head) => (
                <TableHead key={head} numeric>
                  {head}
                </TableHead>
              ))}
              <TableHead>Runs on</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.channels.map((row) => (
              <TableRow key={row.key}>
                <TableCell identity>{row.label}</TableCell>
                {[row.spend, row.reach, row.clicks, row.orders, row.revenue, row.returnOn].map((value, index) => (
                  <TableCell key={CHANNEL_HEADS[index]} numeric>
                    <Value value={value} />
                  </TableCell>
                ))}
                <TableCell className="whitespace-nowrap text-muted-foreground">{row.runsOn}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

function SegmentsCard({ clientId, view }: Readonly<{ clientId: string; view: HomeView }>) {
  return (
    <Card aria-labelledby="home-segments">
      <CardHeader titleId="home-segments" title="Segments" meta="Built from Shopify orders and opt-ins" />
      {view.segments.length === 0 ? (
        <EmptyState title="No segments yet">Segments appear here after the first contact sync.</EmptyState>
      ) : (
        <CardFlush>
          <ul className="m-0 list-none p-0">
            {view.segments.map((segment) => (
              <li key={segment.id} className="flex h-10 min-w-0 items-center gap-3 border-t px-4">
                <span className="min-w-0 flex-1 truncate" title={segment.name}>
                  {segment.name}
                </span>
                <span className="text-muted-foreground tabular-nums">
                  <Value value={segment.size} />
                </span>
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/c/${clientId}/campaigns`}>
                    Send<span className="sr-only"> to {segment.name}</span>
                  </Link>
                </Button>
              </li>
            ))}
          </ul>
        </CardFlush>
      )}
    </Card>
  );
}

export default async function ClientHomePage({ params, searchParams }: Readonly<PageProps<"/c/[client]">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const period = single(query["period"]);
  if (client.businessModel === "lead_gen") return <LeadHome client={client} period={period} />;
  const channel = channelParam(single(query["channel"]));
  const today = localDate(new Date(), client.timezone);
  const months = insightWindow(period, { today, timeZone: client.timezone });
  const [data, menu, adsThrough] = await Promise.all([
    homeData(database(), {
      clientId: client.id,
      timeZone: client.timezone,
      period: months.period,
      previous: months.previous,
    }),
    channelScope(database(), { clientId: client.id, timeZone: client.timezone, period: months.period, channel }),
    adDataThrough(database(), client.id),
  ]);

  const links = engineLinks(process.env);
  const view = homeView(data, months);
  const kpis: readonly KpiView[] = isMarketplace(channel)
    ? channelKpis(menu.row, { channel, window: months.label })
    : view.kpis;
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Home"
          crumbs={[{ label: client.name }]}
          meta={
            data.hasOrders || isMarketplace(channel)
              ? `${comparedPeriod(months, isMarketplace(channel) ? null : adsThrough)}${sample}`
              : undefined
          }
          actions={
            <>
              {data.hasOrders || isMarketplace(channel) ? (
                <PeriodFilter
                  path={`/c/${client.id}`}
                  window={months}
                  today={today}
                  query={{ channel: single(query["channel"]) }}
                />
              ) : null}
              {menu.channels.length > 1 ? (
                <ChannelFilter path={`/c/${client.id}`} current={channel} channels={menu.channels} period={period} />
              ) : null}
              <RunSkillLink clientId={client.id} />
              <Button asChild>
                <Link href={`/c/${client.id}/reports`}>Reports</Link>
              </Button>
              <NewCampaignMenu
                links={{ email: links.listmonk === null ? null : newCampaignUrl(links.listmonk), social: links.postiz }}
              />
            </>
          }
        />
      }
    >
      {data.hasOrders || isMarketplace(channel) ? (
        <>
          {isMarketplace(channel) ? null : (
            <RemainingSteps clientId={client.id} model={client.businessModel} timeZone={client.timezone} />
          )}
          <KpiRow>
            {kpis.map((kpi) => (
              <Stat
                key={kpi.label}
                label={kpi.label}
                value={<Value value={kpi.value} spelled />}
                hint={kpi.hint}
                {...(kpi.change === undefined ? {} : { change: kpi.change })}
              />
            ))}
          </KpiRow>
          <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
            <ReviewCard clientId={client.id} review={view.review} />
            <RunningCard rows={view.running} result="Revenue" meta={`Live, revenue ${months.during}`} />
          </div>
          <ChannelCard view={view} window={months} />
          <SegmentsCard clientId={client.id} view={view} />
        </>
      ) : (
        <FirstSteps clientId={client.id} model={client.businessModel} timeZone={client.timezone}>
          <Card>
            <EmptyState
              title="No orders yet"
              action={
                <Button asChild>
                  <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
                </Button>
              }
            >
              The accounts are connected. Revenue, spend and Actions appear here once their first orders are in.
            </EmptyState>
          </Card>
        </FirstSteps>
      )}
    </PageFrame>
  );
}

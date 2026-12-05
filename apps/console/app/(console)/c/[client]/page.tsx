import { newCampaignUrl } from "@citeladder/adapters/listmonk";
import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { channelMix, homeData } from "@citeladder/db";
import {
  Badge,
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
  TableRowLink,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { engineLinks } from "@/lib/engine-links";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { homeView, type HomeView, type KpiView } from "@/lib/home";
import { insightWindow } from "@/lib/insights";
import { NewCampaignMenu } from "./campaigns/campaign-actions";
import { ShareReport } from "./share-report";
import { RunSkillLink } from "@/components/run-skill-link";
import { ChannelFilter } from "@/components/channel-filter";
import { channelKpis, channelParam, isMarketplace } from "@/lib/marketplaces";

export const metadata: Metadata = { title: "Home" };

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const REVIEW_HEADS = ["Priority", "Action", "Check", "Estimated impact a month"];
const RUNNING_HEADS = ["Channel", "Campaign", "Revenue"];

function HiddenHead({ heads }: Readonly<{ heads: readonly string[] }>) {
  return (
    <TableHeader className="sr-only">
      <TableRow>
        {heads.map((head) => (
          <TableHead key={head}>{head}</TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

function ReviewCard({ clientId, review }: Readonly<{ clientId: string; review: HomeView["review"] }>) {
  return (
    <Card aria-labelledby="home-review" className="xl:col-span-2">
      <CardHeader
        titleId="home-review"
        title="AI found this week"
        meta={review.open === 0 ? undefined : review.meta}
        actions={
          review.open === 0 ? undefined : (
            <Button asChild>
              <Link href={`/c/${clientId}/actions`}>Review all</Link>
            </Button>
          )
        }
      />
      {review.open === 0 ? (
        <EmptyState title="Nothing to review">
          The checks found nothing to change at their last run. New Actions appear here after the next run.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table>
            <HiddenHead heads={REVIEW_HEADS} />
            <TableBody>
              {review.top.map((action) => (
                <TableRow key={action.id}>
                  <TableCell className="w-0">
                    <Badge tone={action.priority.tone}>{action.priority.word}</Badge>
                  </TableCell>
                  <TableCell identity>
                    <TableRowLink href={`/c/${clientId}/actions/${action.id}`}>{action.title}</TableRowLink>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground max-md:hidden">
                    {action.check}
                  </TableCell>
                  <TableCell numeric className="font-medium">
                    <Value value={action.impact} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

function RunningCard({ view, monthName }: Readonly<{ view: HomeView; monthName: string }>) {
  return (
    <Card aria-labelledby="home-running">
      <CardHeader titleId="home-running" title="Running now" meta={`Live, revenue in ${monthName}`} />
      {view.running.length === 0 ? (
        <EmptyState title="Nothing is live">Live campaigns and flows appear here.</EmptyState>
      ) : (
        <CardFlush>
          <Table>
            <HiddenHead heads={RUNNING_HEADS} />
            <TableBody>
              {view.running.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="w-0">
                    <Badge tone="neutral">{row.channel}</Badge>
                  </TableCell>
                  <TableCell identity>
                    <span className="block truncate" title={row.name}>
                      {row.name}
                    </span>
                  </TableCell>
                  <TableCell numeric className="font-medium">
                    <Value value={row.revenue} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

const CHANNEL_HEADS = ["Spend", "Reach or sent", "Clicks", "Orders", "Revenue", "Return"];

function ChannelCard({ view, monthName }: Readonly<{ view: HomeView; monthName: string }>) {
  return (
    <Card aria-labelledby="home-channels">
      <CardHeader titleId="home-channels" title="By channel" meta={`${monthName} · last-click on UTM or coupon`} />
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
  const channel = channelParam(single(query["channel"]));
  const months = insightWindow(period, {
    today: localDate(new Date(), client.timezone),
    timeZone: client.timezone,
  });
  const [data, mix] = await Promise.all([
    homeData(database(), {
      clientId: client.id,
      timeZone: client.timezone,
      period: months.period,
      previous: months.previous,
    }),
    channelMix(database(), { clientId: client.id, timeZone: client.timezone, period: months.period }),
  ]);

  const links = engineLinks(process.env);
  const view = homeView(data, months);
  const kpis: readonly KpiView[] = isMarketplace(channel)
    ? channelKpis(
        mix.find((row) => row.channel === channel),
        { channel, window: months.label },
      )
    : view.kpis;
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Home"
          crumbs={[{ label: client.name }]}
          meta={data.hasOrders || isMarketplace(channel) ? `${months.comparison}${sample}` : undefined}
          actions={
            <>
              <RunSkillLink clientId={client.id} />
              {mix.length > 1 ? (
                <ChannelFilter
                  path={`/c/${client.id}`}
                  current={channel}
                  channels={mix.map((row) => row.channel)}
                  period={period}
                />
              ) : null}
              {data.hasOrders ? <ShareReport /> : null}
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
            <RunningCard view={view} monthName={months.monthName} />
          </div>
          <ChannelCard view={view} monthName={months.monthName} />
          <SegmentsCard clientId={client.id} view={view} />
        </>
      ) : (
        <Card>
          <EmptyState
            title="No orders yet"
            action={
              <Button asChild>
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            Revenue, spend and Actions appear here after the first Shopify and ad account sync. Connect them for this
            client to start.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}

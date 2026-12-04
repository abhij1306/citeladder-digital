"use client";

import type { Display } from "@citeladder/core";
import {
  Absence,
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@citeladder/ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { CHANNEL_TABS, TAB_LABELS, TAB_NOUNS, type ChannelTab } from "@/lib/campaign-tabs";
import type { BoardView } from "@/lib/campaigns";
import { CampaignRowActions } from "./campaign-actions";

type TabValue = "all" | ChannelTab;

export type WeekNav = {
  readonly title: string;
  readonly label: string;
  readonly previous: string;
  readonly next: string | null;
};

type BoardProps = {
  readonly clientId: string;
  readonly timeZone: string;
  readonly view: BoardView;
  readonly week: WeekNav;
  readonly periodLabel: string;
};

function Value({ value }: Readonly<{ value: Display }>) {
  return value.kind === "shown" ? value.text : <Absence reason={value.reason} />;
}

function inTab(tab: TabValue) {
  return (item: { readonly tab: ChannelTab }) => tab === "all" || item.tab === tab;
}

function WeekCard({ view, week, tab }: Readonly<{ view: BoardView; week: WeekNav; tab: TabValue }>) {
  const days = view.days.map((day) => ({ ...day, items: day.items.filter(inTab(tab)) }));
  const empty = days.every((day) => day.items.length === 0);
  return (
    <Card aria-labelledby={`week-title-${tab}`}>
      <CardHeader
        titleId={`week-title-${tab}`}
        title={week.title}
        meta={week.label}
        actions={
          <>
            <Button asChild variant="ghost" size="icon">
              <Link href={week.previous} aria-label="Previous week" scroll={false}>
                <ChevronLeft aria-hidden />
              </Link>
            </Button>
            {week.next === null ? (
              <Button variant="ghost" size="icon" disabled aria-label="Next week: beyond what engines have synced">
                <ChevronRight aria-hidden />
              </Button>
            ) : (
              <Button asChild variant="ghost" size="icon">
                <Link href={week.next} aria-label="Next week" scroll={false}>
                  <ChevronRight aria-hidden />
                </Link>
              </Button>
            )}
          </>
        }
      />
      {empty ? (
        <Text as="p" tone="secondary" className="m-0 px-4 pt-2 pb-4">
          Nothing is scheduled this week.
        </Text>
      ) : (
        <ol className="m-0 grid list-none grid-cols-1 gap-x-2 gap-y-3 p-4 sm:grid-cols-7">
          {days.map((day) => (
            <li key={day.date} className="flex min-w-0 flex-col gap-2">
              <Text variant="caption" tone="secondary">
                {day.label}
              </Text>
              {day.items.map((item) => (
                <div key={item.key} className="flex min-w-0 flex-col gap-1 rounded-md bg-muted px-3 py-2">
                  <Text variant="caption" tone="secondary">
                    {item.channel}
                  </Text>
                  {item.href === null ? (
                    <Text variant="label" className="min-w-0 break-words">
                      {item.title}
                    </Text>
                  ) : (
                    <a
                      href={item.href}
                      target="_blank"
                      rel="noreferrer"
                      className="min-w-0 text-sm leading-5 font-medium break-words text-foreground no-underline hover:underline focus-visible:underline"
                    >
                      {item.title}
                    </a>
                  )}
                </div>
              ))}
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

function CampaignTable({
  view,
  tab,
  clientId,
  timeZone,
  periodLabel,
}: Readonly<{ view: BoardView; tab: TabValue; clientId: string; timeZone: string; periodLabel: string }>) {
  const rows = view.campaigns.filter(inTab(tab));
  const title = tab === "all" ? "All campaigns" : `${TAB_LABELS[tab]} campaigns`;
  return (
    <Card aria-labelledby={`table-title-${tab}`}>
      <CardHeader titleId={`table-title-${tab}`} title={title} meta={periodLabel} />
      {rows.length === 0 ? (
        <EmptyState title={tab === "all" ? "No campaigns" : `No ${TAB_NOUNS[tab]} campaigns`}>
          Campaigns appear here after their engine&apos;s next sync.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table minWidth={1040}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Campaign</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Audience</TableHead>
                <TableHead numeric>Spend</TableHead>
                <TableHead numeric>Clicks</TableHead>
                <TableHead numeric>Orders</TableHead>
                <TableHead numeric>Revenue</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell identity className="truncate font-medium" title={row.name}>
                    {row.name}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{row.channel}</TableCell>
                  <TableCell>
                    <Badge tone={row.status.tone}>{row.status.word}</Badge>
                  </TableCell>
                  <TableCell
                    className="max-w-[220px] truncate text-muted-foreground"
                    title={row.audience.kind === "shown" ? row.audience.text : undefined}
                  >
                    <Value value={row.audience} />
                  </TableCell>
                  <TableCell numeric>
                    <Value value={row.spend} />
                  </TableCell>
                  <TableCell numeric>
                    <Value value={row.clicks} />
                  </TableCell>
                  <TableCell numeric>
                    <Value value={row.orders} />
                  </TableCell>
                  <TableCell numeric>
                    <Value value={row.revenue} />
                  </TableCell>
                  <TableCell className="w-0 py-0">
                    <CampaignRowActions
                      clientId={clientId}
                      timeZone={timeZone}
                      campaign={{ ref: row.ref, name: row.name }}
                      menu={row.menu}
                    />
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

export function CampaignBoard({ clientId, timeZone, view, week, periodLabel }: Readonly<BoardProps>) {
  const [tab, setTab] = useState<TabValue>("all");
  const tabs: readonly TabValue[] = ["all", ...CHANNEL_TABS];
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(tabs.find((name) => name === value) ?? "all")}
      className="flex min-w-0 flex-col gap-4"
    >
      <TabsList aria-label="Channels">
        <TabsTrigger value="all" label="All" count={view.campaigns.length} />
        {CHANNEL_TABS.map((channel) => (
          <TabsTrigger
            key={channel}
            value={channel}
            label={TAB_LABELS[channel]}
            count={view.campaigns.filter(inTab(channel)).length}
          />
        ))}
      </TabsList>
      {tabs.map((value) => (
        <TabsContent key={value} value={value} className="flex min-w-0 flex-col gap-4 outline-none">
          <WeekCard view={view} week={week} tab={value} />
          <CampaignTable view={view} tab={value} clientId={clientId} timeZone={timeZone} periodLabel={periodLabel} />
        </TabsContent>
      ))}
    </Tabs>
  );
}

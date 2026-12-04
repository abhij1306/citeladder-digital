import type { Metadata } from "next";
import { House, Image, Megaphone, Package, Plug, Receipt, Sparkles, Users, Workflow, Zap } from "lucide-react";
import {
  AiSummary,
  Badge,
  Button,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  ChartCard,
  CopyButton,
  Delta,
  EmptyState,
  ErrorState,
  KpiRow,
  PageHeader,
  Sidebar,
  SidebarClient,
  SidebarGroup,
  SidebarItem,
  SidebarNav,
  Skeleton,
  SkeletonRows,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  type BadgeTone,
} from "@citeladder/ui";
import { ClaimedChart, type ChannelClaim } from "./claimed-chart";

export const metadata: Metadata = { title: "UI kit" };

const base = "/c/demo_home_textiles";

const claims: ChannelClaim[] = [
  { channel: "Meta ads", claimed: 290000, matched: 210000 },
  { channel: "Google Ads", claimed: 200000, matched: 140000 },
  { channel: "WhatsApp", claimed: 71000, matched: 71000 },
  { channel: "Email", claimed: 52000, matched: 48000 },
  { channel: "Social, organic", claimed: null, matched: 9000 },
];

type OverClaim = { kind: "measured"; tone: BadgeTone; text: string } | { kind: "absent" };

const byChannel: { channel: string; claimed: string; matched: string; elsewhere: string; over: OverClaim }[] = [
  {
    channel: "Meta ads",
    claimed: "168",
    matched: "96",
    elsewhere: "38",
    over: { kind: "measured", tone: "warning", text: "+38%" },
  },
  {
    channel: "Google Ads",
    claimed: "82",
    matched: "61",
    elsewhere: "38",
    over: { kind: "measured", tone: "warning", text: "+43%" },
  },
  {
    channel: "WhatsApp",
    claimed: "31",
    matched: "31",
    elsewhere: "0",
    over: { kind: "measured", tone: "positive", text: "0%" },
  },
  {
    channel: "Email",
    claimed: "24",
    matched: "22",
    elsewhere: "2",
    over: { kind: "measured", tone: "warning", text: "+8%" },
  },
  { channel: "Social, organic", claimed: "—", matched: "4", elsewhere: "0", over: { kind: "absent" } },
];

const unmatched = [
  { source: "Direct and brand search", orders: "96", revenue: "₹2.3L" },
  { source: "Organic search", orders: "52", revenue: "₹1.3L" },
  { source: "Other referrals", orders: "31", revenue: "₹96K" },
  { source: "AI assistants (ChatGPT, Perplexity)", orders: "9", revenue: "₹24K" },
];

const priorityTone = { High: "negative", Medium: "warning", Low: "neutral" } as const satisfies Record<
  string,
  BadgeTone
>;

const found: { title: string; priority: keyof typeof priorityTone; check: string; impact: string }[] = [
  {
    title: "Move ₹15,000 from Meta prospecting to Google Shopping",
    priority: "High",
    check: "Revenue truth",
    impact: "+₹38,000",
  },
  {
    title: "Add a repeat-purchase flow for baby-gift buyers",
    priority: "Medium",
    check: "Lifecycle",
    impact: "+₹24,000",
  },
  {
    title: "Retire “Gifting reel v2” on Meta and YouTube",
    priority: "High",
    check: "Creative fatigue",
    impact: "+₹9,500",
  },
];

function Navigation() {
  return (
    <Sidebar>
      <SidebarClient name="Demo Home Textiles" meta="8 clients" />
      <SidebarNav label="Main navigation">
        <SidebarGroup>
          <SidebarItem href={base} icon={House} label="Home" />
          <SidebarItem href={`${base}/actions`} icon={Zap} label="Actions" count={12} />
        </SidebarGroup>
        <SidebarGroup label="Insights">
          <SidebarItem href={`${base}/revenue`} icon={Receipt} label="Revenue truth" current />
          <SidebarItem href={`${base}/products`} icon={Package} label="Products" />
          <SidebarItem href={`${base}/creatives`} icon={Image} label="Creatives" />
          <SidebarItem href="https://citeladder.com" icon={Sparkles} label="AI visibility" trailing="CiteLadder" />
        </SidebarGroup>
        <SidebarGroup label="Run">
          <SidebarItem href={`${base}/campaigns`} icon={Megaphone} label="Campaigns" />
          <SidebarItem href={`${base}/flows/abandoned-checkout`} icon={Workflow} label="Flows" />
          <SidebarItem href={`${base}/contacts`} icon={Users} label="Contacts and segments" />
        </SidebarGroup>
        <SidebarGroup label="Settings">
          <SidebarItem href={`${base}/settings`} icon={Plug} label="Connections and agents" />
        </SidebarGroup>
      </SidebarNav>
    </Sidebar>
  );
}

function RevenueTruth() {
  return (
    <>
      <AiSummary
        meta="Revenue truth check · 2 Dec, 06:00 IST"
        action={{ label: "Review Action", href: `${base}/actions/1` }}
      >
        Meta and Google claimed ₹4.9L in November; ₹3.5L of it matches real Shopify orders. Meta and Google both claim
        the same 38 orders. 1 Action raised.
      </AiSummary>
      <KpiRow>
        <Stat label="Shopify revenue" value="₹9.6L" hint="402 orders, 1 to 30 Nov. Source of truth." />
        <Stat label="Matched to a campaign" value="₹4.8L" hint="214 orders matched by UTM or coupon." />
        <Stat label="Claimed by platforms" value="₹6.1L" hint="Sum of every channel's own report." />
        <Stat label="Double-claimed" value="38 orders" hint="Claimed by both Meta and Google." />
      </KpiRow>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <ChartCard
          className="xl:col-span-2"
          title="Claimed vs matched revenue"
          meta="By channel, November"
          description="Meta ads claimed ₹2.9L, ₹2.1L matched. Google Ads claimed ₹2.0L, ₹1.4L matched. WhatsApp ₹71K, all matched. Email claimed ₹52K, ₹48K matched. Social, organic is not reported by the platform; ₹9K matched."
          legend={[
            { series: "chart-3", label: "Platform claim", value: "₹6.1L" },
            { series: "chart-1", label: "Matched to Shopify", value: "₹4.8L" },
          ]}
        >
          <ClaimedChart rows={claims} />
        </ChartCard>
        <Card>
          <CardHeader title="Orders with no campaign" meta="188 orders · ₹4.8L" />
          <CardFlush>
            <ul className="m-0 list-none p-0">
              {unmatched.map((row) => (
                <li key={row.source} className="flex h-10 min-w-0 items-center gap-3 border-t px-4">
                  <span className="min-w-0 flex-1 truncate">{row.source}</span>
                  <span className="text-muted-foreground tabular-nums">{row.orders}</span>
                  <span className="w-16 text-right font-medium tabular-nums">{row.revenue}</span>
                </li>
              ))}
            </ul>
          </CardFlush>
        </Card>
      </div>
      <Card>
        <CardHeader title="By channel" meta="Last-click on UTM or coupon" />
        <CardFlush>
          <Table minWidth={640}>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity>Channel</TableHead>
                <TableHead numeric>Claimed orders</TableHead>
                <TableHead numeric>Matched orders</TableHead>
                <TableHead numeric>Also claimed elsewhere</TableHead>
                <TableHead numeric>Over-claim</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byChannel.map((row) => (
                <TableRow key={row.channel}>
                  <TableCell identity>{row.channel}</TableCell>
                  <TableCell numeric>{row.claimed}</TableCell>
                  <TableCell numeric>{row.matched}</TableCell>
                  <TableCell numeric>{row.elsewhere}</TableCell>
                  <TableCell numeric>
                    {row.over.kind === "measured" ? <Badge tone={row.over.tone}>{row.over.text}</Badge> : "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      </Card>
    </>
  );
}

function Parts() {
  return (
    <>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="AI found this week"
            meta="12 to review, est. +₹82,000 a month"
            actions={
              <Button asChild size="md">
                <a href={`${base}/actions`}>Review all</a>
              </Button>
            }
          />
          <CardFlush>
            <Table>
              <TableBody>
                {found.map((action) => (
                  <TableRow key={action.title}>
                    <TableCell className="w-0">
                      <Badge tone={priorityTone[action.priority]}>{action.priority}</Badge>
                    </TableCell>
                    <TableCell identity>
                      <TableRowLink href={`${base}/actions/1`}>{action.title}</TableRowLink>
                    </TableCell>
                    <TableCell className="text-muted-foreground whitespace-nowrap">{action.check}</TableCell>
                    <TableCell numeric className="font-medium">
                      {action.impact}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardFlush>
        </Card>
        <Card>
          <CardHeader title="Controls and status" />
          <CardBody className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary">Approve</Button>
              <Button>Edit amounts</Button>
              <Button variant="ghost">Decline</Button>
              <Button size="sm">Send test</Button>
              <Button variant="primary" size="lg">
                Run checks now
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="positive">Healthy</Badge>
              <Badge tone="negative">Needs attention</Badge>
              <Badge tone="warning">Tiring</Badge>
              <Badge tone="info">Scheduled</Badge>
              <Badge tone="neutral">Off</Badge>
              <Badge tone="ai">AI says Push</Badge>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Delta change={{ trend: "up", good: true, text: "18%" }} />
              <Delta change={{ trend: "down", good: false, text: "41%" }} />
              <Delta change={{ trend: "up", good: false, text: "₹340" }} />
              <Delta change={{ trend: "flat", text: "±0 orders" }} />
            </div>
          </CardBody>
        </Card>
      </div>
      <Card>
        <Tabs defaultValue="review">
          <div className="px-4 pt-2">
            <TabsList aria-label="Action status">
              <TabsTrigger value="review" label="To review" count={12} />
              <TabsTrigger value="measuring" label="Approved, measuring" count={7} />
              <TabsTrigger value="verified" label="Verified" count={19} />
              <TabsTrigger value="declined" label="Declined" count={5} />
            </TabsList>
          </div>
          <TabsContent value="review" aria-busy="true" aria-label="Loading actions">
            <SkeletonRows rows={3} columns={5} />
          </TabsContent>
          <TabsContent value="measuring">
            <EmptyState title="Nothing is being measured">
              Approved Actions appear here for their 14-day window.
            </EmptyState>
          </TabsContent>
          <TabsContent value="verified">
            <EmptyState title="No verified Actions yet">
              An Action is verified when its window closes with a gain.
            </EmptyState>
          </TabsContent>
          <TabsContent value="declined">
            <EmptyState title="No declined Actions">Declined Actions keep their reason here.</EmptyState>
          </TabsContent>
        </Tabs>
      </Card>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <Card>
          <EmptyState
            title="No orders yet"
            action={
              <Button asChild variant="primary">
                <a href={`${base}/settings`}>Check connection</a>
              </Button>
            }
          >
            Shopify syncs every hour; the first data lands at 10:05.
          </EmptyState>
        </Card>
        <Card>
          <CardHeader title="By channel" />
          <ErrorState
            what="Channel figures did not load."
            reference="req_7f3a21"
            retry={<Button>Retry</Button>}
            copy={<CopyButton value="req_7f3a21" label="Copy reference" />}
          />
        </Card>
        <Card aria-busy="true" aria-label="Loading figures">
          <CardBody className="flex flex-col gap-3">
            <Skeleton className="h-3 w-32" />
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </CardBody>
        </Card>
      </div>
    </>
  );
}

export default function UiKitPage() {
  return (
    <div className="grid h-dvh grid-cols-[64px_minmax(0,1fr)] overflow-hidden xl:grid-cols-[232px_minmax(0,1fr)]">
      <div className="min-h-0 py-2 pl-2">
        <Navigation />
      </div>
      <div className="flex min-h-0 min-w-0 flex-col pt-2">
        <div className="px-4 min-[900px]:px-6">
          <PageHeader
            title="Revenue truth"
            crumbs={[{ label: "Demo Home Textiles", href: base }, { label: "Insights" }]}
            meta="1–30 Nov 2026 · 7-day click window"
            actions={
              <>
                <Button>Share report</Button>
                <Button variant="primary">Run checks now</Button>
              </>
            }
          />
        </div>
        <main className="relative min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-16 [scrollbar-gutter:stable] min-[900px]:px-6">
          <div className="flex min-w-0 flex-col gap-4">
            <RevenueTruth />
            <h2 className="m-0 mt-4 text-base leading-6 font-semibold text-foreground">Parts</h2>
            <Parts />
          </div>
        </main>
      </div>
    </div>
  );
}

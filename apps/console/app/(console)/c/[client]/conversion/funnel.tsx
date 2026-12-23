import {
  Badge,
  Card,
  CardFlush,
  CardHeader,
  KpiRow,
  Stat,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
  Value,
  type BadgeTone,
} from "@citeladder/ui";
import type { ConversionView, PageRow } from "@/lib/conversion";

const VERDICTS: Readonly<Record<PageRow["verdict"], { readonly tone: BadgeTone; readonly text: string }>> = {
  below: { tone: "negative", text: "Below the rest" },
  above: { tone: "positive", text: "Above the rest" },
  usual: { tone: "neutral", text: "No clear gap" },
  few: { tone: "neutral", text: "Too few visits" },
  unmeasured: { tone: "neutral", text: "Not measured" },
};

function FunnelCard({ view, window }: Readonly<{ view: ConversionView; window: string }>) {
  return (
    <Card aria-labelledby="conversion-funnel">
      <CardHeader titleId="conversion-funnel" title="Where visits drop off" meta={window} />
      <div className="flex flex-col gap-1 px-4 pt-2 empty:hidden">
        {view.headline === null ? null : (
          <Text as="p" className="m-0">
            {view.headline}
          </Text>
        )}
        {view.deviceNote === null ? null : (
          <Text as="p" className="m-0">
            {view.deviceNote}
          </Text>
        )}
      </div>
      <CardFlush>
        <Table minWidth={880} label="Funnel steps">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="min-w-56">Step</TableHead>
              <TableHead className="w-full min-w-40">Share of visits</TableHead>
              <TableHead numeric>Visits</TableHead>
              <TableHead numeric>Of all visits</TableHead>
              <TableHead numeric>Of the step before</TableHead>
              <TableHead numeric>Mobile</TableHead>
              <TableHead numeric>Desktop</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.steps.map((step) => (
              <TableRow key={step.key}>
                <TableCell className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-2">
                    {step.label}
                    {step.biggestLoss ? <Badge tone="warning">Biggest loss</Badge> : null}
                  </span>
                </TableCell>
                <TableCell>
                  <span aria-hidden className="block h-3 w-full overflow-hidden rounded-xs bg-muted">
                    <span className="block h-full bg-chart-1" style={{ width: `${step.share * 100}%` }} />
                  </span>
                </TableCell>
                <TableCell numeric>
                  <Value value={step.sessions} />
                </TableCell>
                <TableCell numeric>
                  <Value value={step.ofVisits} />
                </TableCell>
                <TableCell numeric>
                  <Value value={step.ofPrevious} />
                </TableCell>
                <TableCell numeric>
                  <Value value={step.mobile} />
                </TableCell>
                <TableCell numeric>
                  <Value value={step.desktop} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex flex-col gap-1 border-t px-4 py-3">
          {view.notes.map((note) => (
            <Text key={note} as="p" variant="caption" tone="secondary" className="m-0">
              {note}
            </Text>
          ))}
          <Text as="p" variant="caption" tone="secondary" className="m-0">
            Each step counts visits where it happened at least once, in any order. The first row shows visits; below it,
            Mobile and Desktop show the share of that device&apos;s visits.
          </Text>
        </div>
      </CardFlush>
    </Card>
  );
}

function PagesCard({ view, pageCount }: Readonly<{ view: ConversionView; pageCount: number }>) {
  const meta = pageCount > view.pages.length ? `${view.pages.length} most visited of ${pageCount}` : undefined;
  return (
    <Card aria-labelledby="landing-pages">
      <CardHeader titleId="landing-pages" title="By landing page" meta={meta} />
      <CardFlush>
        <Table minWidth={720} label="Conversion by landing page">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>First page of the visit</TableHead>
              <TableHead numeric>Visits</TableHead>
              <TableHead numeric>Converted</TableHead>
              <TableHead numeric>Conversion rate</TableHead>
              <TableHead>Against other pages</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.pages.map((page) => (
              <TableRow key={page.page}>
                <TableCell identity>
                  <span className="block truncate" title={page.page}>
                    {page.page}
                  </span>
                </TableCell>
                <TableCell numeric>{page.sessions}</TableCell>
                <TableCell numeric>
                  <Value value={page.conversions} />
                </TableCell>
                <TableCell numeric>
                  <Value value={page.rate} />
                </TableCell>
                <TableCell>
                  <Badge tone={VERDICTS[page.verdict].tone}>{VERDICTS[page.verdict].text}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
          A page is marked below or above only when its gap to all other pages is larger than chance would explain (95%
          confidence). With many pages, about 1 in 20 can still be marked by chance.
        </Text>
      </CardFlush>
    </Card>
  );
}

export function Funnel({
  view,
  window,
  pageCount,
  noun,
}: Readonly<{ view: ConversionView; window: string; pageCount: number; noun: string }>) {
  const basis = `Visits with at least one ${noun}, divided by all visits. ${window}, from GA4.`;
  return (
    <>
      <KpiRow>
        <Stat label="Visits" value={<Value value={view.sessions} spelled />} hint={`GA4 sessions, ${window}.`} />
        <Stat label="Conversion rate" value={<Value value={view.rate} spelled />} hint={basis} />
        <Stat label="Mobile rate" value={<Value value={view.mobileRate} spelled />} hint={basis} />
        <Stat label="Desktop rate" value={<Value value={view.desktopRate} spelled />} hint={basis} />
      </KpiRow>
      <FunnelCard view={view} window={window} />
      <PagesCard view={view} pageCount={pageCount} />
    </>
  );
}

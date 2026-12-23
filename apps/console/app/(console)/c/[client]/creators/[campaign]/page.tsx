import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { creatorBoard, creatorScript, draftChoices, listAdDrafts } from "@citeladder/db";
import {
  Card,
  CardBody,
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
  Text,
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SalesCells, SalesHeads } from "@/components/creator-sales";
import { draftTitle } from "@/lib/ad-drafts";
import { requireClient } from "@/lib/clients";
import {
  bookingViews,
  campaignFigures,
  campaignMeta,
  CODE_SALES_LIMIT,
  deliverableViews,
  type BookingView,
} from "@/lib/creators";
import { database } from "@/lib/db";
import { AddDeliverable, BookCreator, EditBooking } from "./bookings";
import { Deliverables } from "./deliverables";
import { ScriptCard } from "./script-card";

export const metadata: Metadata = { title: "Creator campaign" };

function Bookings({ clientId, rows }: Readonly<{ clientId: string; rows: readonly BookingView[] }>) {
  const notes = rows.flatMap((row) => row.notes);
  return (
    <Card aria-labelledby="campaign-creators">
      <CardHeader titleId="campaign-creators" title="Creators" meta={CODE_SALES_LIMIT} />
      <CardFlush>
        {rows.length === 0 ? (
          <EmptyState title="No creators booked">
            Book a creator to set the fee, the coupon code and what is due.
          </EmptyState>
        ) : (
          <Table minWidth={980} label="Booked creators">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity className="min-w-44">
                  Creator
                </TableHead>
                <TableHead>Code</TableHead>
                <TableHead numeric>Fee</TableHead>
                <TableHead numeric>Products sent</TableHead>
                <TableHead>Payment</TableHead>
                <SalesHeads />
                <TableHead>Terms</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell identity>
                    <span className="block truncate font-medium" title={`${row.creator}, @${row.handle}`}>
                      {row.creator}
                    </span>
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {row.code === null ? <Text tone="secondary">No code</Text> : <Text variant="code">{row.code}</Text>}
                  </TableCell>
                  <TableCell numeric>{row.fee}</TableCell>
                  <TableCell numeric>{row.productCost}</TableCell>
                  <TableCell>{row.payment}</TableCell>
                  <SalesCells sales={row.sales} />
                  <TableCell>
                    <EditBooking clientId={clientId} booking={row} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardFlush>
      {notes.length === 0 ? null : (
        <ul aria-label="Orders counted elsewhere" className="m-0 flex list-none flex-col gap-1 border-t px-4 py-3">
          {notes.map((note) => (
            <li key={note}>
              <Text variant="caption" tone="secondary">
                {note}
              </Text>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export default async function CreatorCampaignPage({ params }: Readonly<PageProps<"/c/[client]/creators/[campaign]">>) {
  const { client: slug, campaign: campaignId } = await params;
  const client = await requireClient(slug);
  const today = localDate(new Date(), client.timezone);
  const [board, { products }, drafts] = await Promise.all([
    creatorBoard(database(), { clientId: client.id, timeZone: client.timezone, today }),
    draftChoices(database(), client.id),
    listAdDrafts(database(), client.id),
  ]);
  const campaign = board.campaigns.find((row) => row.id === campaignId);
  if (campaign === undefined) notFound();
  const scope = { clientId: client.id, campaignId: campaign.id };
  const script = await creatorScript(database(), scope);
  const bookings = bookingViews(board, { campaignId: campaign.id, today });
  const deliverables = deliverableViews(board, { clientId: client.id, today, campaignId: campaign.id });
  const booked = new Set(bookings.map((row) => row.creatorId));
  const free = board.creators
    .filter((row) => !row.archived && !booked.has(row.id))
    .map(({ id, name, handle }) => ({ id, name, handle }));
  const openDrafts = drafts
    .filter((draft) => draft.status === "draft")
    .map((draft) => ({ id: draft.id, title: draftTitle(draft) }));
  const product = products.find((row) => row.id === campaign.productId);
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title={campaign.name}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Creators", href: `/c/${client.id}/creators` },
          ]}
          meta={`${campaignMeta(campaign)}${sample}`}
          actions={
            free.length === 0 ? undefined : (
              <BookCreator clientId={client.id} campaignId={campaign.id} creators={free} variant="primary" />
            )
          }
        />
      }
    >
      <KpiRow>
        {campaignFigures(board, { today, campaignId: campaign.id }).map((figure) => (
          <Stat
            key={figure.label}
            label={figure.label}
            value={<Value value={figure.value} spelled />}
            hint={figure.hint}
          />
        ))}
      </KpiRow>
      <Card aria-labelledby="campaign-brief">
        <CardHeader titleId="campaign-brief" title="Brief" meta={product?.title} />
        <CardBody>
          <Text as="p" className="m-0 max-w-[720px] [overflow-wrap:anywhere] whitespace-pre-line">
            {campaign.brief}
          </Text>
        </CardBody>
      </Card>
      <ScriptCard scope={scope} row={script} timeZone={client.timezone} />
      <Bookings clientId={client.id} rows={bookings} />
      <Card aria-labelledby="campaign-deliverables">
        <CardHeader
          titleId="campaign-deliverables"
          title="Deliverables"
          actions={bookings.length === 0 ? undefined : <AddDeliverable clientId={client.id} bookings={bookings} />}
        />
        <CardFlush>
          {deliverables.length === 0 ? (
            <EmptyState title="Nothing due yet">
              {bookings.length === 0
                ? "Book a creator first, then add what they will make and when."
                : "Add what each creator will make and when it is due."}
            </EmptyState>
          ) : (
            <Deliverables clientId={client.id} rows={deliverables} drafts={openDrafts} today={today} />
          )}
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

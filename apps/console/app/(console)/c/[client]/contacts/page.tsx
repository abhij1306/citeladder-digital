import { formatInr } from "@citeladder/core";
import { contactBoard } from "@citeladder/db";
import {
  Absence,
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
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClientWith } from "@/lib/clients";
import { contactLabel, optedIn, segmentNames, shareOf, shortDate } from "@/lib/contacts";
import { database } from "@/lib/db";
import { screenMeta } from "@/lib/screen-meta";
import { NewSegmentDialog } from "./new-segment";

export const metadata: Metadata = { title: "Contacts and segments" };

const count = (value: number) => value.toLocaleString("en-IN");

function Count({ value }: Readonly<{ value: number | null }>) {
  return value === null ? <Absence reason="not_measured" /> : count(value);
}

export default async function ContactsPage({ params }: Readonly<PageProps<"/c/[client]/contacts">>) {
  const client = await requireClientWith((await params).client, "contacts");
  const board = await contactBoard(database(), client.id);
  const { totals } = board;
  const empty = totals.contacts === 0 && board.segments.length === 0;
  return (
    <PageFrame
      header={
        <PageHeader
          title="Contacts and segments"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Run" }]}
          meta={screenMeta(client.id, "Synced from Shopify every hour")}
          actions={<NewSegmentDialog clientId={client.id} />}
        />
      }
    >
      {empty ? (
        <Card>
          <EmptyState title="No contacts yet">
            Buyers and subscribers appear here after the first Shopify sync. Segments appear when they are created here
            or in Twenty.
          </EmptyState>
        </Card>
      ) : (
        <>
          <KpiRow>
            <Stat label="Contacts" value={count(totals.contacts)} hint="Buyers and subscribers" />
            <Stat
              label="Email opted in"
              value={count(totals.emailOptIn)}
              hint={shareOf(totals.emailOptIn, totals.contacts)}
            />
            <Stat
              label="WhatsApp opted in"
              value={count(totals.waOptIn)}
              hint={shareOf(totals.waOptIn, totals.contacts)}
            />
            <Stat label="Repeat buyers" value={count(totals.repeatBuyers)} hint="2 or more orders" />
          </KpiRow>
          <Card aria-labelledby="segments-title">
            <CardHeader
              titleId="segments-title"
              title="Segments"
              meta="Rules run in Twenty; ad audience sync is not set up yet"
            />
            {board.segments.length === 0 ? (
              <EmptyState title="No segments yet">
                Create a segment to group contacts by consent or city. Its rule runs in Twenty.
              </EmptyState>
            ) : (
              <CardFlush>
                <Table minWidth={960}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead identity className="min-w-[240px]">
                        Segment
                      </TableHead>
                      <TableHead numeric>Contacts</TableHead>
                      <TableHead numeric>Email</TableHead>
                      <TableHead numeric>WhatsApp</TableHead>
                      <TableHead>Ad audience</TableHead>
                      <TableHead>Flows using it</TableHead>
                      <TableHead>AI note</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {board.segments.map((segment) => (
                      <TableRow key={segment.segmentId}>
                        <TableCell identity className="truncate" title={segment.name}>
                          {segment.name}
                        </TableCell>
                        <TableCell numeric>
                          <Count value={segment.size} />
                        </TableCell>
                        <TableCell numeric>
                          <Count value={segment.emailReachable} />
                        </TableCell>
                        <TableCell numeric>
                          <Count value={segment.waReachable} />
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {segment.adAudienceRef ?? <Absence reason="not_set" />}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {segment.flows.length === 0 ? "None" : segment.flows.join(", ")}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Absence reason="not_measured" />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardFlush>
            )}
          </Card>
          <Card aria-labelledby="contacts-title">
            <CardHeader
              titleId="contacts-title"
              title="Contacts"
              meta={`Latest ${board.contacts.length} by last order · ${client.timezone}`}
            />
            {board.contacts.length === 0 ? (
              <EmptyState title="No contacts yet">
                Buyers and subscribers appear here after the first Shopify sync.
              </EmptyState>
            ) : (
              <CardFlush>
                <Table minWidth={880}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead identity className="min-w-[160px]">
                        Contact
                      </TableHead>
                      <TableHead>City</TableHead>
                      <TableHead numeric>Orders</TableHead>
                      <TableHead numeric>Spent</TableHead>
                      <TableHead numeric>Last order</TableHead>
                      <TableHead>Opted in</TableHead>
                      <TableHead>Segments</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {board.contacts.map((contact) => (
                      <TableRow key={contact.contactKey}>
                        <TableCell identity className="truncate">
                          {contactLabel(contact.contactKey)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {contact.city ?? <Absence reason="not_set" />}
                        </TableCell>
                        <TableCell numeric>{count(contact.ordersCount)}</TableCell>
                        <TableCell numeric>
                          {contact.ordersCount === 0 ? (
                            <Absence reason="not_applicable" />
                          ) : (
                            formatInr(contact.spentPaise)
                          )}
                        </TableCell>
                        <TableCell numeric>
                          {contact.lastOrderAt === null ? (
                            <Absence reason="not_applicable" />
                          ) : (
                            shortDate(contact.lastOrderAt, client.timezone)
                          )}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">{optedIn(contact)}</TableCell>
                        <TableCell className="whitespace-nowrap text-muted-foreground">
                          {contact.segments.length === 0 ? (
                            <Absence reason="not_set" />
                          ) : (
                            segmentNames(contact.segments, board.segments).join(", ")
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardFlush>
            )}
          </Card>
        </>
      )}
    </PageFrame>
  );
}

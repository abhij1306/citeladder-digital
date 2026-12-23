import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { creatorBoard, draftChoices } from "@citeladder/db";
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
  TableRowLink,
  Text,
  Value,
  textClass,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { SalesCells, SalesHeads } from "@/components/creator-sales";
import { requireUser } from "@/lib/auth/viewer";
import { requireClientWith } from "@/lib/clients";
import { creatorContactBox } from "@/lib/creator-api";
import {
  attention,
  campaignFigures,
  campaignRows,
  CODE_SALES_LIMIT,
  creatorRows,
  type AttentionItem,
  type CampaignView,
  type CreatorView,
} from "@/lib/creators";
import { database } from "@/lib/db";
import { formatCount } from "@/lib/insights";
import { CreatorContact, type ContactAccess } from "./creator-contact";
import { AddCreator, NewCampaign } from "./new-entries";

export const metadata: Metadata = { title: "Creators" };

function Attention({ clientId, items }: Readonly<{ clientId: string; items: readonly AttentionItem[] }>) {
  return (
    <Card aria-labelledby="creators-attention">
      <CardHeader titleId="creators-attention" title="Needs attention" />
      <CardBody>
        {items.length === 0 ? (
          <Text as="p" tone="secondary" className="m-0">
            Nothing is late, waiting for approval or losing its ad rights.
          </Text>
        ) : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {items.map((item) => (
              <li key={item.key}>
                <Link
                  href={`/c/${clientId}/creators/${item.campaignId}`}
                  className={`${textClass("label")} no-underline hover:underline focus-visible:underline`}
                >
                  {item.text}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function Campaigns({ clientId, rows }: Readonly<{ clientId: string; rows: readonly CampaignView[] }>) {
  return (
    <Card aria-labelledby="creator-campaigns">
      <CardHeader titleId="creator-campaigns" title="Campaigns" meta={CODE_SALES_LIMIT} />
      <CardFlush>
        {rows.length === 0 ? (
          <EmptyState title="No campaigns yet">
            Create a campaign to write a brief, book creators and track what they owe you.
          </EmptyState>
        ) : (
          <Table minWidth={980} label="Creator campaigns">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity className="min-w-52">
                  Campaign
                </TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead numeric>Creators</TableHead>
                <TableHead numeric>Content approved</TableHead>
                <TableHead numeric>Cost</TableHead>
                <SalesHeads />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell identity>
                    <TableRowLink href={`/c/${clientId}/creators/${row.id}`} className="font-medium">
                      {row.name}
                    </TableRowLink>
                  </TableCell>
                  <TableCell>{row.kind}</TableCell>
                  <TableCell className="whitespace-nowrap">{row.dates}</TableCell>
                  <TableCell numeric>{formatCount(row.creators)}</TableCell>
                  <TableCell numeric>{row.delivered}</TableCell>
                  <TableCell numeric>{row.cost}</TableCell>
                  <SalesCells sales={row.sales} />
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardFlush>
    </Card>
  );
}

function CreatorList({
  clientId,
  rows,
  access,
}: Readonly<{ clientId: string; rows: readonly CreatorView[]; access: ContactAccess }>) {
  return (
    <Card aria-labelledby="creator-list">
      <CardHeader titleId="creator-list" title="Creators" meta={`${formatCount(rows.length)} on the list`} />
      <CardFlush>
        {rows.length === 0 ? (
          <EmptyState title="No creators on the list">Add a creator before you book one for a campaign.</EmptyState>
        ) : (
          <Table minWidth={1080} label="Creator list">
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead identity className="min-w-52">
                  Creator
                </TableHead>
                <TableHead>Platform</TableHead>
                <TableHead numeric>Followers</TableHead>
                <TableHead>Topic</TableHead>
                <TableHead numeric>Campaigns</TableHead>
                <TableHead numeric>Cost</TableHead>
                <SalesHeads />
                <TableHead>Contact</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell identity>
                    <span className="flex min-w-0 items-baseline gap-2" title={`${row.name}, @${row.handle}`}>
                      <span className="min-w-0 truncate font-medium">{row.name}</span>
                      <Text variant="caption" tone="secondary" className="min-w-0 shrink-[10] truncate">
                        @{row.handle}
                      </Text>
                    </span>
                  </TableCell>
                  <TableCell>{row.platform}</TableCell>
                  <TableCell numeric>
                    <Value value={row.followers} />
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    <Value value={row.niche} />
                  </TableCell>
                  <TableCell numeric>{formatCount(row.campaigns)}</TableCell>
                  <TableCell numeric>{row.cost}</TableCell>
                  <SalesCells sales={row.sales} />
                  <TableCell>
                    <CreatorContact clientId={clientId} creator={row} access={access} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardFlush>
    </Card>
  );
}

export default async function CreatorsPage({ params }: Readonly<PageProps<"/c/[client]/creators">>) {
  const client = await requireClientWith((await params).client, "creators");
  const { user } = await requireUser();
  const today = localDate(new Date(), client.timezone);
  const [board, { products }] = await Promise.all([
    creatorBoard(database(), { clientId: client.id, timeZone: client.timezone, today }),
    draftChoices(database(), client.id),
  ]);
  const creators = creatorRows(board, today);
  const filled = creators.length > 0 || board.campaigns.length > 0;
  const access = { ready: creatorContactBox(process.env) !== null, admin: user.role === "admin" };
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Creators"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Run" }]}
          meta={filled ? `All campaigns to date${sample}` : undefined}
          actions={
            filled ? (
              <>
                <AddCreator clientId={client.id} />
                <NewCampaign clientId={client.id} products={products} variant="primary" />
              </>
            ) : undefined
          }
        />
      }
    >
      {filled ? (
        <>
          <KpiRow>
            {campaignFigures(board, { today }).map((figure) => (
              <Stat
                key={figure.label}
                label={figure.label}
                value={<Value value={figure.value} spelled />}
                hint={figure.hint}
              />
            ))}
          </KpiRow>
          <Attention clientId={client.id} items={attention(board, today)} />
          <Campaigns clientId={client.id} rows={campaignRows(board, today)} />
          <CreatorList clientId={client.id} rows={creators} access={access} />
        </>
      ) : (
        <Card>
          <EmptyState title="No creators yet" action={<AddCreator clientId={client.id} variant="primary" />}>
            Add the influencers and content creators you work with for this client. Then book them into a campaign with
            a brief, a fee and a coupon code.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}

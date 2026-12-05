import { DEMO_CLIENT_SLUG, localDate } from "@citeladder/core";
import { productsData } from "@citeladder/db";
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
  Value,
} from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { SummaryBanner } from "@/components/summary-banner";
import { requireClient } from "@/lib/clients";
import { database } from "@/lib/db";
import { insightWindow } from "@/lib/insights";
import { productsView, type ProductRowView } from "@/lib/products";
import { CostUpload } from "./cost-upload";
import { RunSkillLink } from "@/components/run-skill-link";

export const metadata: Metadata = { title: "Products" };

const NUMERIC_HEADS = ["MRP", "Units", "Revenue", "Ad spend", "Margin after ads", "Stock", "Returns"] as const;

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function ProductRow({ row }: Readonly<{ row: ProductRowView }>) {
  return (
    <TableRow>
      <TableCell identity>
        <span className="block truncate font-medium" title={row.title}>
          {row.title}
        </span>
      </TableCell>
      <TableCell numeric>{row.mrp}</TableCell>
      <TableCell numeric>{row.units}</TableCell>
      <TableCell numeric>{row.revenue}</TableCell>
      <TableCell numeric>
        <Value value={row.adSpend} />
      </TableCell>
      <TableCell numeric className={row.loss ? "text-negative" : undefined}>
        <Value value={row.margin} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.stock} />
      </TableCell>
      <TableCell numeric>
        <Value value={row.returns} />
      </TableCell>
      <TableCell>
        {row.aiSays === null ? (
          <span className="text-muted-foreground">No Action</span>
        ) : (
          <a
            href={row.aiSays.href}
            className="relative inline-flex rounded-xs"
            aria-label={`AI says: ${row.aiSays.word}`}
          >
            <Badge tone="ai">{row.aiSays.word}</Badge>
          </a>
        )}
      </TableCell>
    </TableRow>
  );
}

function ProductsTable({ rows }: Readonly<{ rows: readonly ProductRowView[] }>) {
  return (
    <Card aria-labelledby="products-margin">
      <CardHeader titleId="products-margin" title="Products by margin after ads" meta="Highest margin first" />
      <CardFlush>
        <Table minWidth={1040}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity className="min-w-60">
                Product
              </TableHead>
              {NUMERIC_HEADS.map((head) => (
                <TableHead key={head} numeric>
                  {head}
                </TableHead>
              ))}
              <TableHead>AI says</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <ProductRow key={row.key} row={row} />
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

export default async function ProductsPage({ params, searchParams }: Readonly<PageProps<"/c/[client]/products">>) {
  const [{ client: slug }, query] = await Promise.all([params, searchParams]);
  const client = await requireClient(slug);
  const months = insightWindow(single(query["period"]), {
    today: localDate(new Date(), client.timezone),
    timeZone: client.timezone,
  });
  const data = await productsData(database(), {
    clientId: client.id,
    timeZone: client.timezone,
    period: months.period,
  });
  const view = productsView(data, { clientId: client.id, timeZone: client.timezone, window: months });
  const sample = client.id === DEMO_CLIENT_SLUG ? " · Sample data" : "";
  return (
    <PageFrame
      header={
        <PageHeader
          title="Products"
          crumbs={[{ label: client.name, href: `/c/${client.id}` }, { label: "Insights" }]}
          meta={data.hasProducts ? `${view.meta}${sample}` : undefined}
          actions={
            <>
              <RunSkillLink clientId={client.id} />
              {data.hasProducts ? <CostUpload clientId={client.id} /> : null}
            </>
          }
        />
      }
    >
      {data.hasProducts ? (
        <>
          {view.summary === null ? null : <SummaryBanner summary={view.summary} />}
          <KpiRow>
            {view.kpis.map((kpi) => (
              <Stat key={kpi.label} label={kpi.label} value={<Value value={kpi.value} />} hint={kpi.hint} />
            ))}
          </KpiRow>
          <ProductsTable rows={view.rows} />
        </>
      ) : (
        <Card>
          <EmptyState
            title="No products yet"
            action={
              <Button asChild variant="primary">
                <Link href={`/c/${client.id}/settings`}>Open Connections and agents</Link>
              </Button>
            }
          >
            Products and their margin after ads fill in after the first Shopify sync. Upload a cost sheet once they are
            here.
          </EmptyState>
        </Card>
      )}
    </PageFrame>
  );
}

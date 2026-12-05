import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Text, Value } from "@citeladder/ui";
import type { AdRowView } from "@/lib/marketplaces";

const NUMERIC_HEADS = ["Spend", "Clicks", "Ad sales", "ACoS"] as const;

export function MarketplaceAdsTable({ label, rows }: Readonly<{ label: string; rows: readonly AdRowView[] }>) {
  return (
    <>
      <Table minWidth={820} label={label}>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead identity className="min-w-60">
              Campaign
            </TableHead>
            <TableHead>Channel</TableHead>
            {NUMERIC_HEADS.map((head) => (
              <TableHead key={head} numeric>
                {head}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell identity>
                <span className="block truncate font-medium" title={row.name}>
                  {row.name}
                </span>
              </TableCell>
              <TableCell>{row.channel}</TableCell>
              <TableCell numeric>{row.spend}</TableCell>
              <TableCell numeric>{row.clicks}</TableCell>
              <TableCell numeric>{row.sales}</TableCell>
              <TableCell numeric>
                <Value value={row.acos} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <Text as="p" variant="caption" tone="secondary" className="m-0 border-t px-4 py-3">
        Ad sales are attributed by the marketplace and are never mixed with orders matched to Shopify.
      </Text>
    </>
  );
}

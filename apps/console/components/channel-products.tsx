import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Value } from "@citeladder/ui";
import type { ChannelProductView } from "@/lib/marketplaces";

const NUMERIC_HEADS = ["Units", "Revenue", "Fees", "Ad spend", "Margin after fees and ads"] as const;

type ChannelProductsTableProps = {
  readonly label: string;
  readonly rows: readonly ChannelProductView[];
  readonly withChannel?: boolean;
};

export function ChannelProductsTable({ label, rows, withChannel = false }: Readonly<ChannelProductsTableProps>) {
  return (
    <Table minWidth={withChannel ? 980 : 860} label={label}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity className="min-w-60">
            Product
          </TableHead>
          {withChannel ? <TableHead>Channel</TableHead> : null}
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
              <span className="block truncate font-medium" title={row.title}>
                {row.title}
              </span>
            </TableCell>
            {withChannel ? <TableCell>{row.channel}</TableCell> : null}
            <TableCell numeric>{row.units}</TableCell>
            <TableCell numeric>{row.revenue}</TableCell>
            <TableCell numeric>
              <Value value={row.fees} />
            </TableCell>
            <TableCell numeric>
              <Value value={row.adSpend} />
            </TableCell>
            <TableCell numeric className={row.loss ? "text-negative" : undefined}>
              <Value value={row.margin} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

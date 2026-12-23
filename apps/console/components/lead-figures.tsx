import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Value } from "@citeladder/ui";
import type { LeadFigureRow } from "@/lib/leads";

const HEADS = [
  "Spend",
  "Claimed leads",
  "Leads",
  "Qualified",
  "Customers",
  "Revenue",
  "Cost per lead",
  "Cost per qualified",
  "Cost per customer",
];

type LeadFigureTableProps = Readonly<{
  label: string;
  identity: string;
  rows: readonly (LeadFigureRow & { readonly channel?: string })[];
}>;

export function LeadFigureTable({ label, identity, rows }: LeadFigureTableProps) {
  const withChannel = rows.some((row) => row.channel !== undefined);
  return (
    <Table minWidth={withChannel ? 1160 : 1060} label={label}>
      <TableHeader>
        <TableRow className="hover:bg-transparent">
          <TableHead identity>{identity}</TableHead>
          {withChannel ? <TableHead>Channel</TableHead> : null}
          {HEADS.map((head) => (
            <TableHead key={head} numeric>
              {head}
            </TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map(({ key, label: name, channel, figures }) => (
          <TableRow key={key}>
            <TableCell identity>
              <span className="block truncate" title={name}>
                {name}
              </span>
            </TableCell>
            {withChannel ? <TableCell className="whitespace-nowrap text-muted-foreground">{channel}</TableCell> : null}
            <TableCell numeric>
              <Value value={figures.spend} />
            </TableCell>
            <TableCell numeric>
              <Value value={figures.claimed} />
            </TableCell>
            <TableCell numeric>{figures.leads}</TableCell>
            <TableCell numeric>{figures.qualified}</TableCell>
            <TableCell numeric>{figures.customers}</TableCell>
            <TableCell numeric>
              <Value value={figures.revenue} />
            </TableCell>
            <TableCell numeric>
              <Value value={figures.costPerLead} />
            </TableCell>
            <TableCell numeric>
              <Value value={figures.costPerQualified} />
            </TableCell>
            <TableCell numeric>
              <Value value={figures.costPerCustomer} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

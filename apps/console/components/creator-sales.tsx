import { TableCell, TableHead, Value } from "@citeladder/ui";
import type { SalesView } from "@/lib/creators";

const HEADS = ["Code orders", "Code sales", "Return"] as const;

export function SalesHeads() {
  return HEADS.map((head) => (
    <TableHead key={head} numeric>
      {head}
    </TableHead>
  ));
}

export function SalesCells({ sales }: Readonly<{ sales: SalesView }>) {
  return (
    <>
      <TableCell numeric>
        <Value value={sales.orders} />
      </TableCell>
      <TableCell numeric>
        <Value value={sales.sales} />
      </TableCell>
      <TableCell numeric>
        <Value value={sales.times} />
      </TableCell>
    </>
  );
}

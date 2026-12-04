import { PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../skeletons";

export default function ProductsLoading() {
  return (
    <PageFrame busy label="Loading products" header={<PageHeader title="Products" />}>
      <div className="flex flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-full" />
      </div>
      <KpiSkeleton />
      <TableCardSkeleton rows={9} columns={9} />
    </PageFrame>
  );
}

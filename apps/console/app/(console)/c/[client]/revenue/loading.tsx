import { PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { ChartCardSkeleton, KpiSkeleton, ListCardSkeleton, TableCardSkeleton } from "../skeletons";

export default function RevenueTruthLoading() {
  return (
    <PageFrame busy label="Loading revenue truth" header={<PageHeader title="Revenue truth" />}>
      <div className="flex flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-full" />
      </div>
      <KpiSkeleton />
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <ChartCardSkeleton className="xl:col-span-2" />
        <ListCardSkeleton rows={4} />
      </div>
      <TableCardSkeleton rows={5} columns={5} />
    </PageFrame>
  );
}

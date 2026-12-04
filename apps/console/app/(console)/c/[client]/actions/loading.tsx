import { PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../skeletons";

const TABS = ["review", "measuring", "verified", "declined"];

export default function ActionsLoading() {
  return (
    <PageFrame width="reading" busy label="Loading actions" header={<PageHeader title="Actions" />}>
      <div className="flex h-8 items-center gap-4 shadow-[inset_0_-1px_0_var(--border)]">
        {TABS.map((tab) => (
          <Skeleton key={tab} className="h-3 w-24" />
        ))}
      </div>
      <KpiSkeleton />
      <TableCardSkeleton rows={8} columns={5} />
    </PageFrame>
  );
}

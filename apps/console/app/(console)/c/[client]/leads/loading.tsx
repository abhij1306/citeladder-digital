import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, ListCardSkeleton, TableCardSkeleton } from "../skeletons";

export default function LeadsLoading() {
  return (
    <PageFrame busy label="Loading leads" header={<PageHeader title="Leads" />}>
      <KpiSkeleton />
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <ListCardSkeleton rows={6} />
        <ListCardSkeleton rows={6} />
      </div>
      <TableCardSkeleton rows={5} columns={10} />
      <TableCardSkeleton rows={5} columns={11} />
    </PageFrame>
  );
}

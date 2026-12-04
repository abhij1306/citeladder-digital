import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, ListCardSkeleton, TableCardSkeleton } from "./skeletons";

export default function ClientHomeLoading() {
  return (
    <PageFrame busy label="Loading home" header={<PageHeader title="Home" />}>
      <KpiSkeleton />
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <ListCardSkeleton rows={3} className="xl:col-span-2" />
        <ListCardSkeleton rows={5} />
      </div>
      <TableCardSkeleton rows={6} columns={8} />
      <ListCardSkeleton rows={5} />
    </PageFrame>
  );
}

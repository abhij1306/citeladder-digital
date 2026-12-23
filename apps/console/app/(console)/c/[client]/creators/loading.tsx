import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, ListCardSkeleton, TableCardSkeleton } from "../skeletons";

export default function CreatorsLoading() {
  return (
    <PageFrame busy label="Loading creators" header={<PageHeader title="Creators" />}>
      <KpiSkeleton />
      <ListCardSkeleton rows={3} />
      <TableCardSkeleton rows={2} columns={9} />
      <TableCardSkeleton rows={5} columns={10} />
    </PageFrame>
  );
}

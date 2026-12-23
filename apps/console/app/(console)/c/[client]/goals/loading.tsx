import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../skeletons";

export default function GoalsLoading() {
  return (
    <PageFrame busy label="Loading goals" header={<PageHeader title="Goals and plan" />}>
      <KpiSkeleton />
      <TableCardSkeleton rows={4} columns={5} />
    </PageFrame>
  );
}

import { PageFrame, PageHeader } from "@citeladder/ui";
import { TableCardSkeleton } from "../skeletons";

export default function ReportsLoading() {
  return (
    <PageFrame busy label="Loading reports" header={<PageHeader title="Reports" />}>
      <TableCardSkeleton rows={4} columns={3} />
    </PageFrame>
  );
}

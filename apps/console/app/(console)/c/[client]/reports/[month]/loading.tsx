import { PageFrame, PageHeader } from "@citeladder/ui";
import { ListCardSkeleton, TableCardSkeleton } from "../../skeletons";

export default function ReportLoading() {
  return (
    <PageFrame width="reading" busy label="Loading report" header={<PageHeader title="Report" />}>
      <ListCardSkeleton rows={4} />
      <TableCardSkeleton rows={4} columns={5} />
    </PageFrame>
  );
}

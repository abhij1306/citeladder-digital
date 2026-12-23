import { PageFrame, PageHeader } from "@citeladder/ui";
import { FormCardSkeleton, TableCardSkeleton } from "../../skeletons";

export default function ReportLoading() {
  return (
    <PageFrame width="reading" busy label="Loading report" header={<PageHeader title="Report" />}>
      <FormCardSkeleton groups={2} />
      <TableCardSkeleton rows={4} columns={5} />
    </PageFrame>
  );
}

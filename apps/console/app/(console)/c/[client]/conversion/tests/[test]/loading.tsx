import { PageFrame, PageHeader } from "@citeladder/ui";
import { ListCardSkeleton, TableCardSkeleton } from "../../../skeletons";

export default function PageTestLoading() {
  return (
    <PageFrame busy label="Loading page test" header={<PageHeader title="Page test" />}>
      <ListCardSkeleton rows={5} />
      <TableCardSkeleton rows={2} columns={6} />
    </PageFrame>
  );
}

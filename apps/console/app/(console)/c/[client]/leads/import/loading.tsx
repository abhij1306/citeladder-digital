import { PageFrame, PageHeader } from "@citeladder/ui";
import { ListCardSkeleton, TableCardSkeleton } from "../../skeletons";

export default function ImportLeadsLoading() {
  return (
    <PageFrame busy label="Loading lead imports" header={<PageHeader title="Import leads" />}>
      <ListCardSkeleton rows={4} />
      <TableCardSkeleton rows={5} columns={6} />
    </PageFrame>
  );
}

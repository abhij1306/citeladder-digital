import { PageFrame, PageHeader } from "@citeladder/ui";
import { ListCardSkeleton } from "../../../skeletons";

export default function PageAuditLoading() {
  return (
    <PageFrame busy label="Loading page check" header={<PageHeader title="Page check" />}>
      <ListCardSkeleton rows={4} />
      <ListCardSkeleton rows={3} />
    </PageFrame>
  );
}

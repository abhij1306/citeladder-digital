import { PageFrame, PageHeader } from "@citeladder/ui";
import { TableCardSkeleton } from "../../skeletons";
import { SectionNavSkeleton } from "../section-nav-skeleton";

export default function PageAuditLoading() {
  return (
    <PageFrame busy label="Loading checked pages" header={<PageHeader title="Page checks" />}>
      <SectionNavSkeleton />
      <TableCardSkeleton rows={6} columns={4} />
    </PageFrame>
  );
}

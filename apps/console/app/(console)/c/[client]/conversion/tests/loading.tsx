import { PageFrame, PageHeader } from "@citeladder/ui";
import { TableCardSkeleton } from "../../skeletons";
import { SectionNavSkeleton } from "../section-nav-skeleton";

export default function PageTestsLoading() {
  return (
    <PageFrame busy label="Loading page tests" header={<PageHeader title="Page tests" />}>
      <SectionNavSkeleton />
      <TableCardSkeleton rows={6} columns={5} />
    </PageFrame>
  );
}

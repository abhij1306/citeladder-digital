import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../skeletons";
import { SectionNavSkeleton } from "./section-nav-skeleton";

export default function ConversionLoading() {
  return (
    <PageFrame busy label="Loading landing pages" header={<PageHeader title="Landing pages" />}>
      <SectionNavSkeleton />
      <KpiSkeleton />
      <TableCardSkeleton rows={5} columns={7} />
      <TableCardSkeleton rows={8} columns={5} />
    </PageFrame>
  );
}

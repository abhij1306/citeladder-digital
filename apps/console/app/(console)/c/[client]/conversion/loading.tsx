import { PageFrame, PageHeader } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../skeletons";

export default function ConversionLoading() {
  return (
    <PageFrame busy label="Loading conversion" header={<PageHeader title="Conversion" />}>
      <KpiSkeleton />
      <TableCardSkeleton rows={5} columns={6} />
      <TableCardSkeleton rows={8} columns={5} />
    </PageFrame>
  );
}

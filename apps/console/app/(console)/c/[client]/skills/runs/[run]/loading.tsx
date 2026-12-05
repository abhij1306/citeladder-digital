import { PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { KpiSkeleton, TableCardSkeleton } from "../../../skeletons";

export default function SkillReportLoading() {
  return (
    <PageFrame busy label="Loading the skill report" width="reading" header={<PageHeader title="Skill report" />}>
      <div className="flex flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-full" />
      </div>
      <KpiSkeleton />
      <TableCardSkeleton rows={3} columns={3} />
      <TableCardSkeleton rows={2} columns={2} />
    </PageFrame>
  );
}

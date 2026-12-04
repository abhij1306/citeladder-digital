import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { ListCardSkeleton, TableCardSkeleton } from "../../skeletons";

const SIDE = ["change", "measure", "decision"];

export default function ActionDetailLoading() {
  return (
    <PageFrame width="reading" busy label="Loading action" header={<PageHeader title="Action" />}>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 xl:col-span-2">
          <div className="flex flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
            <Skeleton className="h-3 w-48" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-3/4" />
          </div>
          <TableCardSkeleton rows={2} columns={5} />
          <ListCardSkeleton rows={4} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          {SIDE.map((key) => (
            <Card key={key} className="flex flex-col gap-3 p-4">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-full" />
            </Card>
          ))}
        </div>
      </div>
    </PageFrame>
  );
}

import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { TableCardSkeleton } from "../skeletons";

const GOALS = ["first", "second", "third", "fourth"];

export default function GoalsLoading() {
  return (
    <PageFrame busy label="Loading goals" header={<PageHeader title="Goals and plan" />}>
      <div className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {GOALS.map((goal) => (
          <Card key={goal}>
            <div className="flex flex-col gap-3 p-4">
              <div className="flex h-5 items-center">
                <Skeleton className="h-3 w-32" />
              </div>
              <div className="flex h-8 items-center">
                <Skeleton className="h-6 w-28" />
              </div>
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-40" />
            </div>
          </Card>
        ))}
      </div>
      <TableCardSkeleton rows={4} columns={6} />
      <TableCardSkeleton rows={4} columns={5} />
    </PageFrame>
  );
}

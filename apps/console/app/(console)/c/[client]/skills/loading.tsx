import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { TableCardSkeleton } from "../skeletons";

const CARDS = ["a", "b", "c", "d", "e", "f"];

export default function SkillsLoading() {
  return (
    <PageFrame busy label="Loading skills" header={<PageHeader title="Skills" />}>
      <div className="grid min-w-0 grid-cols-1 gap-4 min-[900px]:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((key) => (
          <Card key={key} className="flex flex-col gap-3 p-4">
            <div className="flex flex-col gap-1">
              <div className="flex h-6 items-center">
                <Skeleton className="h-4 w-40" />
              </div>
              <div className="flex h-10 flex-col justify-center gap-2">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
            </div>
            <div className="flex h-11 items-center justify-between border-t pt-3">
              <Skeleton className="h-3 w-36" />
              <Skeleton className="h-8 w-14" />
            </div>
          </Card>
        ))}
      </div>
      <TableCardSkeleton rows={5} columns={6} />
    </PageFrame>
  );
}

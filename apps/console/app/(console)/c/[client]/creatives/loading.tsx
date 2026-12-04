import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";

const CARDS = ["a", "b", "c", "d", "e", "f"];

export default function CreativesLoading() {
  return (
    <PageFrame busy label="Loading creatives" header={<PageHeader title="Creatives" />}>
      <div className="flex flex-col gap-2 rounded-lg bg-accent-soft px-4 py-3">
        <Skeleton className="h-3 w-40" />
        <Skeleton className="h-3 w-full" />
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-4 min-[900px]:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((key) => (
          <Card key={key} className="flex flex-col gap-3 p-4">
            <div className="flex flex-col gap-1">
              <div className="flex h-6 items-center justify-between">
                <Skeleton className="h-4 w-40" />
                <Skeleton className="h-3 w-12" />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-28" />
              </div>
            </div>
            <Skeleton className="h-16 w-full" />
            <div className="flex h-7 items-center">
              <Skeleton className="h-3 w-full" />
            </div>
            <div className="flex h-7 items-center">
              <Skeleton className="h-3 w-full" />
            </div>
          </Card>
        ))}
      </div>
    </PageFrame>
  );
}

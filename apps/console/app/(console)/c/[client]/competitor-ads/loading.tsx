import { Card, CardBody, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";

const SIGNALS = ["a", "b", "c", "d"];
const FILTERS = ["a", "b", "c", "d"];
const CARDS = ["a", "b", "c", "d", "e", "f", "g", "h"];

export default function CompetitorAdsLoading() {
  return (
    <PageFrame busy label="Loading competitor ads" header={<PageHeader title="Competitor ads" />}>
      <Card>
        <div className="flex h-14 items-center px-4">
          <Skeleton className="h-4 w-40" />
        </div>
        <CardBody className="grid grid-cols-1 gap-6 min-[900px]:grid-cols-2 xl:grid-cols-4">
          {SIGNALS.map((key) => (
            <div key={key} className="flex flex-col gap-2">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-full" />
              <Skeleton className="h-3 w-3/4" />
            </div>
          ))}
        </CardBody>
      </Card>
      <div className="flex gap-2">
        {FILTERS.map((key) => (
          <Skeleton key={key} className="h-8 w-28" />
        ))}
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-4 min-[640px]:grid-cols-2 xl:grid-cols-4">
        {CARDS.map((key) => (
          <Card key={key} className="overflow-hidden">
            <Skeleton className="aspect-video w-full rounded-none" />
            <div className="flex flex-col gap-2 p-4">
              <Skeleton className="h-4 w-32" />
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-3 w-20" />
            </div>
          </Card>
        ))}
      </div>
    </PageFrame>
  );
}

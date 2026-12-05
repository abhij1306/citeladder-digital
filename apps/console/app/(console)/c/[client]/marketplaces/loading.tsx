import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";
import { TableCardSkeleton } from "../skeletons";

const CARDS = ["amazon", "flipkart", "blinkit"];
const FIGURES = ["sales", "fees", "ads", "margin", "stock", "last"];

export default function MarketplacesLoading() {
  return (
    <PageFrame busy label="Loading marketplaces" header={<PageHeader title="Marketplaces" />}>
      <div className="grid min-w-0 grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {CARDS.map((card) => (
          <Card key={card}>
            <div className="flex min-h-8 items-center px-4 pt-4">
              <Skeleton className="h-4 w-24" />
            </div>
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-4">
              {FIGURES.map((figure) => (
                <div key={figure} className="flex flex-col gap-1">
                  <Skeleton className="h-3 w-20" />
                  <Skeleton className="h-3 w-16" />
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
      <TableCardSkeleton rows={8} columns={7} />
    </PageFrame>
  );
}

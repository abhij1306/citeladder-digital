import { Card, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";

const CARDS = [
  { key: "brief", lines: 2 },
  { key: "copy", lines: 4 },
  { key: "visuals", lines: 3 },
  { key: "ads", lines: 3 },
];

export default function AdDraftLoading() {
  return (
    <PageFrame width="reading" busy label="Loading ad draft" header={<PageHeader title="Ad draft" />}>
      {CARDS.map((card) => (
        <Card key={card.key} className="flex flex-col gap-4 p-4">
          <div className="flex h-6 items-center">
            <Skeleton className="h-4 w-32" />
          </div>
          {Array.from({ length: card.lines }, (_, line) => (
            <div key={`${card.key}-${line}`} className="flex h-5 items-center">
              <Skeleton className="h-3 w-full" />
            </div>
          ))}
        </Card>
      ))}
    </PageFrame>
  );
}

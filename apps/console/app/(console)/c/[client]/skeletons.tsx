import { Card, CardBody, CardFlush, cn, Skeleton, SkeletonRows } from "@citeladder/ui";

const FIGURES = ["first", "second", "third", "fourth"];

export function KpiSkeleton() {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {FIGURES.map((key) => (
        <div key={key} className="flex flex-col gap-1 rounded-lg border bg-card p-4 shadow-card">
          <div className="flex h-5 items-center">
            <Skeleton className="h-3 w-32" />
          </div>
          <div className="flex h-8 items-center">
            <Skeleton className="h-6 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}

function HeadSkeleton() {
  return (
    <div className="flex min-h-8 items-center gap-3 px-4 pt-4">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-3 w-40" />
    </div>
  );
}

export function ListCardSkeleton({ rows, className }: Readonly<{ rows: number; className?: string }>) {
  return (
    <Card className={className}>
      <HeadSkeleton />
      <CardFlush>
        {Array.from({ length: rows }, (_, row) => (
          <div key={row} className="flex h-10 items-center gap-3 border-t px-4">
            <Skeleton className="h-3 flex-[3]" />
            <Skeleton className="h-3 w-16" />
          </div>
        ))}
      </CardFlush>
    </Card>
  );
}

export function ActionCardSkeleton() {
  return (
    <Card>
      <HeadSkeleton />
      <CardBody className="flex flex-col gap-4">
        <div className="flex h-5 items-center">
          <Skeleton className="h-3 w-full max-w-[720px]" />
        </div>
        <Skeleton className="h-8 w-32" />
      </CardBody>
    </Card>
  );
}

export function TableCardSkeleton({ rows, columns }: Readonly<{ rows: number; columns: number }>) {
  return (
    <Card>
      <HeadSkeleton />
      <CardFlush>
        <SkeletonRows rows={rows} columns={columns} />
      </CardFlush>
    </Card>
  );
}

export function ChartCardSkeleton({ className }: Readonly<{ className?: string }>) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <HeadSkeleton />
      <div className="px-4 pt-4">
        <Skeleton className="h-60 w-full" />
      </div>
      <div className="flex gap-2 p-4">
        <Skeleton className="h-14 w-36" />
        <Skeleton className="h-14 w-36" />
      </div>
    </Card>
  );
}

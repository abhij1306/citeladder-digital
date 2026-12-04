import { Card, CardFlush, CardHeader, PageFrame, PageHeader, Skeleton, SkeletonRows } from "@citeladder/ui";

export default function AdminLoading() {
  return (
    <PageFrame width="reading" busy label="Loading admin" header={<PageHeader title="Admin" />}>
      <div className="flex h-8 items-center gap-4 shadow-[inset_0_-1px_0_var(--border)]">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-4 w-20" />
      </div>
      <Card>
        <CardHeader title={<Skeleton className="h-6 w-24" />} />
        <CardFlush>
          <SkeletonRows rows={4} columns={5} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

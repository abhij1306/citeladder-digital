import { Card, CardFlush, CardHeader, PageFrame, PageHeader, Skeleton, SkeletonRows } from "@citeladder/ui";

export default function AllClientsLoading() {
  return (
    <PageFrame busy label="Loading clients" header={<PageHeader title="All clients" />}>
      <Card>
        <CardHeader title={<Skeleton className="h-6 w-24" />} />
        <CardFlush>
          <SkeletonRows rows={4} columns={8} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

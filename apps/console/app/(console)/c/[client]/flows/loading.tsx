import { Card, CardFlush, CardHeader, PageFrame, PageHeader, SkeletonRows } from "@citeladder/ui";

export default function FlowsLoading() {
  return (
    <PageFrame busy label="Loading flows" header={<PageHeader title="Flows" />}>
      <Card>
        <CardHeader title="All flows" />
        <CardFlush>
          <SkeletonRows rows={4} columns={3} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

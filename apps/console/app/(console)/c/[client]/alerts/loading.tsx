import { Card, CardFlush, CardHeader, PageFrame, PageHeader, SkeletonRows } from "@citeladder/ui";

export default function AlertsLoading() {
  return (
    <PageFrame width="reading" busy label="Loading alerts" header={<PageHeader title="Alerts" />}>
      <Card>
        <CardHeader title="Recent alerts" />
        <CardFlush>
          <SkeletonRows rows={5} columns={3} />
        </CardFlush>
      </Card>
      <Card>
        <CardHeader title="Who gets messages" />
        <CardFlush>
          <SkeletonRows rows={3} columns={5} />
        </CardFlush>
      </Card>
      <Card>
        <CardHeader title="What raises an alert" />
        <CardFlush>
          <SkeletonRows rows={6} columns={4} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

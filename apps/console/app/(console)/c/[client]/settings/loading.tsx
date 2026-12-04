import { Card, CardFlush, CardHeader, PageFrame, PageHeader, SkeletonRows } from "@citeladder/ui";

export default function SettingsLoading() {
  return (
    <PageFrame
      width="reading"
      busy
      label="Loading connections and agents"
      header={<PageHeader title="Connections and agents" />}
    >
      <Card>
        <CardHeader title="Data connections" />
        <CardFlush>
          <SkeletonRows rows={8} columns={5} />
        </CardFlush>
      </Card>
      <Card>
        <CardHeader title="Agents" />
        <CardFlush>
          <SkeletonRows rows={9} columns={8} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

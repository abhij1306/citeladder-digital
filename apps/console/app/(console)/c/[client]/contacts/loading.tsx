import {
  Card,
  CardFlush,
  CardHeader,
  KpiRow,
  PageFrame,
  PageHeader,
  Skeleton,
  SkeletonRows,
  Stat,
} from "@citeladder/ui";

const FIGURES = ["Contacts", "Email opted in", "WhatsApp opted in", "Repeat buyers"] as const;

export default function ContactsLoading() {
  return (
    <PageFrame busy label="Loading contacts" header={<PageHeader title="Contacts and segments" />}>
      <KpiRow>
        {FIGURES.map((label) => (
          <Stat key={label} label={label} value={<Skeleton className="my-1 h-6 w-20" />} />
        ))}
      </KpiRow>
      <Card>
        <CardHeader title="Segments" />
        <CardFlush>
          <SkeletonRows rows={7} columns={7} />
        </CardFlush>
      </Card>
      <Card>
        <CardHeader title="Contacts" />
        <CardFlush>
          <SkeletonRows rows={5} columns={7} />
        </CardFlush>
      </Card>
    </PageFrame>
  );
}

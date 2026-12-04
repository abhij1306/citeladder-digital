import { Card, CardBody, PageFrame, PageHeader, Skeleton } from "@citeladder/ui";

export default function ClientHomeLoading() {
  return (
    <PageFrame busy label="Loading home" header={<PageHeader title="Home" />}>
      <Card>
        <CardBody className="flex flex-col gap-4">
          <Skeleton className="h-6 w-48" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {["id", "zone", "open"].map((key) => (
              <div key={key} className="flex flex-col gap-1">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-5 w-32" />
              </div>
            ))}
          </div>
        </CardBody>
      </Card>
    </PageFrame>
  );
}

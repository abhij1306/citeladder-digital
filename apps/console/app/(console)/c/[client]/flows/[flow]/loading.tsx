import { Card, CardBody, CardFlush, CardHeader, PageFrame, PageHeader, Skeleton, SkeletonRows } from "@citeladder/ui";

const STEPS = ["trigger", "wait", "message", "branch", "offer-wait", "offer", "audience", "exit"] as const;

export default function FlowLoading() {
  return (
    <PageFrame busy label="Loading flow" header={<PageHeader title="Flow" />}>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 min-[1280px]:grid-cols-3">
        <Card className="min-[1280px]:col-span-2">
          <CardHeader title="Steps" />
          <CardBody className="flex flex-col gap-4">
            {STEPS.map((step) => (
              <Skeleton key={step} className="h-10 w-full" />
            ))}
          </CardBody>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <Card>
            <CardHeader title="Results" />
            <CardBody className="grid grid-cols-3 gap-4">
              {["entered", "ordered", "revenue"].map((figure) => (
                <div key={figure} className="flex flex-col gap-1">
                  <Skeleton className="h-4 w-16" />
                  <Skeleton className="h-8 w-20" />
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Step" />
            <CardBody className="flex flex-col gap-2">
              <Skeleton className="h-5 w-full" />
              <Skeleton className="h-5 w-full" />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Results by step" />
            <CardFlush>
              <SkeletonRows rows={3} columns={4} />
            </CardFlush>
          </Card>
        </div>
      </div>
    </PageFrame>
  );
}

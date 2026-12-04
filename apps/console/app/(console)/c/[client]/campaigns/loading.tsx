import { Card, PageFrame, PageHeader, Skeleton, SkeletonRows } from "@citeladder/ui";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const TABS = ["all", "ads", "email", "whatsapp", "social"];

export default function CampaignsLoading() {
  return (
    <PageFrame busy label="Loading campaigns" header={<PageHeader title="Campaigns" />}>
      <div className="flex h-8 items-center gap-4 shadow-[inset_0_-1px_0_var(--border)]">
        {TABS.map((tab) => (
          <Skeleton key={tab} className="h-3 w-16" />
        ))}
      </div>
      <Card>
        <div className="flex min-h-8 items-center px-4 pt-4">
          <Skeleton className="h-4 w-24" />
        </div>
        <div className="grid grid-cols-1 gap-x-2 gap-y-3 p-4 sm:grid-cols-7">
          {DAYS.map((day) => (
            <div key={day} className="flex flex-col gap-2">
              <Skeleton className="h-3 w-12" />
              <Skeleton className="h-14 w-full" />
            </div>
          ))}
        </div>
      </Card>
      <Card>
        <div className="flex min-h-8 items-center px-4 pt-4">
          <Skeleton className="h-4 w-32" />
        </div>
        <div className="mt-4">
          <SkeletonRows rows={8} columns={8} />
        </div>
      </Card>
    </PageFrame>
  );
}

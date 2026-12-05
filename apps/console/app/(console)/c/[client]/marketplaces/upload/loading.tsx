import { PageFrame, PageHeader } from "@citeladder/ui";
import { ListCardSkeleton } from "../../skeletons";

export default function UploadReportLoading() {
  return (
    <PageFrame busy label="Loading report upload" header={<PageHeader title="Upload report" />}>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 xl:grid-cols-2">
        <ListCardSkeleton rows={4} />
        <ListCardSkeleton rows={4} />
      </div>
      <ListCardSkeleton rows={3} />
    </PageFrame>
  );
}

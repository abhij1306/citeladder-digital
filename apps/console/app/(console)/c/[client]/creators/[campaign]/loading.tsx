import { PageFrame, PageHeader } from "@citeladder/ui";
import { ActionCardSkeleton, KpiSkeleton, ListCardSkeleton, TableCardSkeleton } from "../../skeletons";

export default function CreatorCampaignLoading() {
  return (
    <PageFrame busy label="Loading the creator campaign" header={<PageHeader title="Creator campaign" />}>
      <KpiSkeleton />
      <ListCardSkeleton rows={2} />
      <ActionCardSkeleton />
      <TableCardSkeleton rows={3} columns={9} />
      <TableCardSkeleton rows={4} columns={5} />
    </PageFrame>
  );
}

"use client";

import { PageError, type PageErrorProps } from "../../../../../page-error";

export default function CreatorCampaignError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Creator campaign" what="This creator campaign did not load." />;
}

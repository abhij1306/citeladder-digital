"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function CampaignsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Campaigns" what="Campaigns did not load." />;
}

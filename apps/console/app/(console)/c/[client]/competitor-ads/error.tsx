"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function CompetitorAdsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Competitor ads" what="Competitor ads did not load." />;
}

"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function MarketplacesError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Marketplaces" what="Marketplaces did not load." />;
}

"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function LeadsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Leads" what="Leads did not load." />;
}

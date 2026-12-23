"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ReportsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Reports" what="Reports did not load." />;
}

"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function AlertsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Alerts" what="Alerts did not load." />;
}

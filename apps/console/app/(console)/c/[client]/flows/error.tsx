"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function FlowsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Flows" what="Flows did not load." />;
}

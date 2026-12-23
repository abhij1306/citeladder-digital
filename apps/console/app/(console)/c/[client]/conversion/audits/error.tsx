"use client";

import { PageError, type PageErrorProps } from "../../../../../page-error";

export default function PageAuditError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Page checks" what="The checked pages did not load." />;
}

"use client";

import { PageError, type PageErrorProps } from "../../../../../../page-error";

export default function PageTestsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Page tests" what="The test log did not load." />;
}

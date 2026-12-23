"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function GoalsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Goals and plan" what="Goals did not load." />;
}

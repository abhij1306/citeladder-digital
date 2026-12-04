"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ActionsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Actions" what="Actions did not load." />;
}

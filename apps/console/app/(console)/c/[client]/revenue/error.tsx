"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function RevenueError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Revenue truth" what="Revenue truth did not load." />;
}

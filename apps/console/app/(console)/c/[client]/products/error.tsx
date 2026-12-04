"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ProductsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Products" what="Products did not load." />;
}

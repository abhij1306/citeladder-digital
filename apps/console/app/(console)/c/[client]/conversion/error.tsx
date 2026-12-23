"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ConversionError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Landing pages" what="Landing page data did not load." />;
}

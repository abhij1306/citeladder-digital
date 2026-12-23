"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function ConversionError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Conversion" what="Conversion data did not load." />;
}

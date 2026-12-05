"use client";

import { PageError, type PageErrorProps } from "../../../../../page-error";

export default function UploadReportError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Upload report" what="The report upload page did not load." />;
}

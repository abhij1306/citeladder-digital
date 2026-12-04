"use client";

import { PageError, type PageErrorProps } from "../page-error";

export default function ConsoleError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} />;
}

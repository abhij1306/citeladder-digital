"use client";

import { PageError, type PageErrorProps } from "../../../page-error";

export default function HomeError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Home" what="Home did not load." />;
}

"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function CreatorsError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Creators" what="Creators did not load." />;
}

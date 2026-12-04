"use client";

import { PageError, type PageErrorProps } from "../../../../page-error";

export default function CreativesError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Creatives" what="Creatives did not load." />;
}

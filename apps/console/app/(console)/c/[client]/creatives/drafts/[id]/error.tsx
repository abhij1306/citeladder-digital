"use client";

import { PageError, type PageErrorProps } from "../../../../../../page-error";

export default function AdDraftError(props: Readonly<PageErrorProps>) {
  return <PageError {...props} title="Ad draft" what="The ad draft did not load." />;
}

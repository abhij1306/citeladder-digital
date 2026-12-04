"use client";

import { PageError, type PageErrorProps } from "./page-error";

export default function RootError(props: Readonly<PageErrorProps>) {
  return (
    <div className="flex h-dvh min-w-0 flex-col pt-2">
      <PageError {...props} />
    </div>
  );
}

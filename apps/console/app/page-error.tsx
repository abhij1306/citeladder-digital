"use client";

import { Button, Card, CopyButton, ErrorState, PageFrame, PageHeader } from "@citeladder/ui";

export type PageErrorProps = { readonly error: Error & { digest?: string }; readonly reset: () => void };

type Screen = { readonly title?: string; readonly what?: string; readonly width?: "fill" | "reading" };

export function PageError({
  error,
  reset,
  title = "Something did not load",
  what = "This page did not load.",
  width = "fill",
}: Readonly<PageErrorProps & Screen>) {
  const reference = error.digest ?? "unavailable";
  return (
    <PageFrame width={width} header={<PageHeader title={title} />}>
      <Card>
        <ErrorState
          what={what}
          reference={reference}
          retry={<Button onClick={reset}>Retry</Button>}
          copy={<CopyButton value={reference} label="Copy reference" />}
        />
      </Card>
    </PageFrame>
  );
}

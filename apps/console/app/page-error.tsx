"use client";

import { Button, Card, CopyButton, ErrorState, PageFrame, PageHeader } from "@citeladder/ui";

export type PageErrorProps = { readonly error: Error & { digest?: string }; readonly reset: () => void };

export function PageError({ error, reset }: Readonly<PageErrorProps>) {
  const reference = error.digest ?? "unavailable";
  return (
    <PageFrame header={<PageHeader title="Something did not load" />}>
      <Card>
        <ErrorState
          what="This page could not be read from the database."
          reference={reference}
          retry={<Button onClick={reset}>Retry</Button>}
          copy={<CopyButton value={reference} label="Copy reference" />}
        />
      </Card>
    </PageFrame>
  );
}

"use client";

import { Button, Card, CopyButton, ErrorState, PageFrame, PageHeader } from "@citeladder/ui";
import type { PageErrorProps } from "../../../../page-error";

export default function ContactsError({ error, reset }: Readonly<PageErrorProps>) {
  const reference = error.digest ?? "unavailable";
  return (
    <PageFrame header={<PageHeader title="Contacts and segments" />}>
      <Card>
        <ErrorState
          what="Contacts and segments did not load."
          reference={reference}
          retry={<Button onClick={reset}>Retry</Button>}
          copy={<CopyButton value={reference} label="Copy reference" />}
        />
      </Card>
    </PageFrame>
  );
}

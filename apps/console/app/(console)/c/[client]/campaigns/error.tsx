"use client";

import { Button, Card, CopyButton, ErrorState, PageFrame, PageHeader } from "@citeladder/ui";
import type { PageErrorProps } from "../../../../page-error";

export default function CampaignsError({ error, reset }: Readonly<PageErrorProps>) {
  const reference = error.digest ?? "unavailable";
  return (
    <PageFrame header={<PageHeader title="Campaigns" />}>
      <Card>
        <ErrorState
          what="Campaigns did not load."
          reference={reference}
          retry={<Button onClick={reset}>Retry</Button>}
          copy={<CopyButton value={reference} label="Copy reference" />}
        />
      </Card>
    </PageFrame>
  );
}

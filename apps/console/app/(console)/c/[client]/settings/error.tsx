"use client";

import { Button, Card, CopyButton, ErrorState, PageFrame, PageHeader } from "@citeladder/ui";
import type { PageErrorProps } from "../../../../page-error";

export default function SettingsError({ error, reset }: Readonly<PageErrorProps>) {
  const reference = error.digest ?? "unavailable";
  return (
    <PageFrame width="reading" header={<PageHeader title="Connections and agents" />}>
      <Card>
        <ErrorState
          what="Connections and agents did not load."
          reference={reference}
          retry={<Button onClick={reset}>Retry</Button>}
          copy={<CopyButton value={reference} label="Copy reference" />}
        />
      </Card>
    </PageFrame>
  );
}

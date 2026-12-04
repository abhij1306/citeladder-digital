import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import Link from "next/link";

export default function ClientNotFound() {
  return (
    <PageFrame header={<PageHeader title="Client not found" />}>
      <Card>
        <EmptyState
          title="No active client with this ID"
          action={
            <Button asChild>
              <Link href="/">Back to Home</Link>
            </Button>
          }
        >
          The client may have been archived, or the link has a typo. Choose a client from the switcher.
        </EmptyState>
      </Card>
    </PageFrame>
  );
}

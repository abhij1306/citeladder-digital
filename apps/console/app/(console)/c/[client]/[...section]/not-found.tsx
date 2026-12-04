import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import Link from "next/link";

export default function SectionNotFound() {
  return (
    <PageFrame header={<PageHeader title="Page not found" />}>
      <Card>
        <EmptyState
          title="There is no page at this address"
          action={
            <Button asChild>
              <Link href="/">Back to Home</Link>
            </Button>
          }
        >
          Check the link, or choose a section from the sidebar.
        </EmptyState>
      </Card>
    </PageFrame>
  );
}

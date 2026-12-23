import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/clients";

export const metadata: Metadata = { title: "Page not found", robots: { index: false, follow: false } };

export default async function UnknownSectionPage({ params }: Readonly<PageProps<"/c/[client]/[...section]">>) {
  const client = await requireClient((await params).client);
  return (
    <PageFrame
      header={<PageHeader title="Page not found" crumbs={[{ label: client.name, href: `/c/${client.id}` }]} />}
    >
      <Card>
        <EmptyState
          title="There is no page at this address"
          action={
            <Button asChild>
              <Link href={`/c/${client.id}`}>Back to Home</Link>
            </Button>
          }
        >
          Check the link, or choose a section from the sidebar.
        </EmptyState>
      </Card>
    </PageFrame>
  );
}

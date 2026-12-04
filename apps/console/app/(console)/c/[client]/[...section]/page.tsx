import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { requireClient } from "@/lib/clients";

export const metadata: Metadata = { title: "Not available yet" };

export default async function UnbuiltSectionPage({ params }: Readonly<PageProps<"/c/[client]/[...section]">>) {
  const client = await requireClient((await params).client);
  return (
    <PageFrame header={<PageHeader title="Not available yet" crumbs={[{ label: client.name }]} />}>
      <Card>
        <EmptyState
          title="This page is not in the Console yet"
          action={
            <Button asChild>
              <Link href={`/c/${client.id}`}>Back to Home</Link>
            </Button>
          }
        >
          Home, Revenue truth, Campaigns and Admin work today. The other sections in the sidebar arrive in the next
          releases.
        </EmptyState>
      </Card>
    </PageFrame>
  );
}

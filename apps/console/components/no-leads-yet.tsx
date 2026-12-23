import { Button, Card, EmptyState } from "@citeladder/ui";
import Link from "next/link";
import type { ReactNode } from "react";

export function NoLeadsYet({ clientId, children }: Readonly<{ clientId: string; children: ReactNode }>) {
  return (
    <Card>
      <EmptyState
        title="No leads yet"
        action={
          <Button asChild variant="primary">
            <Link href={`/c/${clientId}/leads/import`}>Import leads</Link>
          </Button>
        }
      >
        {children}
      </EmptyState>
    </Card>
  );
}

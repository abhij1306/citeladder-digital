import { Button, Card, EmptyState } from "@citeladder/ui";
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { authConfigFromEnv } from "@/lib/auth/config";

export const metadata: Metadata = { title: "No access" };

export default async function ForbiddenPage() {
  await connection();
  const dev = authConfigFromEnv().mode === "dev";
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto p-4">
      <Card className="w-full max-w-[480px]">
        <EmptyState
          level={1}
          title="You do not have access to this page"
          action={
            dev ? (
              <Button asChild>
                <Link href="/login">Switch user</Link>
              </Button>
            ) : undefined
          }
        >
          Your email is not an active Console user, or your role cannot open this page. Ask a Cube27 admin to add you or
          change your role.
        </EmptyState>
      </Card>
    </main>
  );
}

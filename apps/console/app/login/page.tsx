import { listUsers } from "@citeladder/db";
import { Card, CardBody, EmptyState, Text } from "@citeladder/ui";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { authConfigFromEnv } from "@/lib/auth/config";
import { database } from "@/lib/db";

export const metadata: Metadata = { title: "Sign in" };

const roleLabels = { admin: "Admin", marketer: "Marketer" } as const;

export default async function LoginPage({ searchParams }: Readonly<PageProps<"/login">>) {
  if (authConfigFromEnv().mode !== "dev") notFound();
  const [users, query] = await Promise.all([listUsers(database()), searchParams]);
  const active = users.filter((user) => user.active);
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto p-4">
      <Card className="w-full max-w-[400px]">
        <header className="flex min-w-0 items-baseline gap-2 px-4 pt-4">
          <Text as="h1" variant="heading" className="m-0">
            Sign in
          </Text>
          <Text variant="caption" tone="secondary">
            Development mode
          </Text>
        </header>
        {active.length === 0 ? (
          <EmptyState title="No users yet">Run pnpm db:seed to add the first admin, then reload this page.</EmptyState>
        ) : (
          <CardBody className="flex flex-col gap-3">
            <Text as="p" tone="secondary" className="m-0">
              Choose who to sign in as. In production, Cloudflare Access signs you in with your work email.
            </Text>
            {query.error === undefined ? null : (
              <Text as="p" role="alert" className="m-0 text-negative">
                That user is not active any more. Choose another.
              </Text>
            )}
            <form method="post" action="/api/auth/dev" className="m-0 flex flex-col gap-2">
              {active.map((user) => (
                <button
                  key={user.id}
                  type="submit"
                  name="email"
                  value={user.email}
                  className="flex min-h-11 w-full min-w-0 items-center gap-3 rounded-md bg-card px-3 py-1 text-left shadow-control hover:bg-muted"
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <Text variant="label" className="truncate">
                      {user.name}
                    </Text>
                    <Text variant="caption" tone="secondary" className="truncate">
                      {user.email}
                    </Text>
                  </span>
                  <Text variant="caption" tone="secondary">
                    {roleLabels[user.role]}
                  </Text>
                </button>
              ))}
            </form>
          </CardBody>
        )}
      </Card>
    </main>
  );
}

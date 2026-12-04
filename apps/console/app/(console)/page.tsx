import { Button, Card, EmptyState, PageFrame, PageHeader } from "@citeladder/ui";
import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LAST_CLIENT_COOKIE } from "@/lib/auth/config";
import { requireUser } from "@/lib/auth/viewer";
import { activeClients } from "@/lib/clients";

export default async function StartPage() {
  const [viewer, clients, jar] = await Promise.all([requireUser(), activeClients(), cookies()]);
  const last = jar.get(LAST_CLIENT_COOKIE)?.value;
  const target = clients.find((client) => client.id === last) ?? clients[0];
  if (target !== undefined) redirect(`/c/${target.id}`);
  const admin = viewer.user.role === "admin";
  return (
    <PageFrame header={<PageHeader title="Clients" />}>
      <Card>
        <EmptyState
          title="No clients yet"
          action={
            admin ? (
              <Button asChild variant="primary">
                <Link href="/admin">Add client</Link>
              </Button>
            ) : undefined
          }
        >
          {admin
            ? "Each client gets its own data, checks and Actions. Add the first one in Admin."
            : "Each client gets its own data, checks and Actions. Ask an admin to add the first one."}
        </EmptyState>
      </Card>
    </PageFrame>
  );
}

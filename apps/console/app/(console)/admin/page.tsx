import { DEFAULT_TIMEZONE, formatLocalDateTime } from "@citeladder/core";
import {
  agencyDetails,
  listClients,
  listUsers,
  mediaGeneratorConfig,
  recentAudit,
  serviceKeyDates,
  type AgencyProfile,
} from "@citeladder/db";
import {
  Badge,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Text,
} from "@citeladder/ui";
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth/viewer";
import { database } from "@/lib/db";
import { single } from "@/lib/search-params";
import { AgencyCard, type AgencyView } from "./agency-card";
import { AddClientDialog, ClientRowMenu, InviteUserDialog, UserRowMenu } from "./admin-actions";
import { AiVideos, ServiceKeys } from "./service-keys";

export const metadata: Metadata = { title: "Admin" };

const roleLabels = { admin: "Admin", marketer: "Marketer" } as const;

function ClientStatus({ active }: Readonly<{ active: boolean }>) {
  return active ? <Badge tone="positive">Active</Badge> : <Badge tone="neutral">Archived</Badge>;
}

const TABS: ReadonlySet<string | undefined> = new Set(["clients", "users", "keys", "agency", "audit"]);

function agencyView(agency: AgencyProfile | null): AgencyView {
  if (agency === null) return { name: "", contact: "", logo: null };
  const { name, contact, logo } = agency;
  return { name, contact, logo: logo === null ? null : `data:${logo.type};base64,${logo.bytes.toString("base64")}` };
}

export default async function AdminPage({ searchParams }: Readonly<PageProps<"/admin">>) {
  const [viewer, query] = await Promise.all([requireAdmin(), searchParams]);
  const tab = single(query["tab"]);
  const db = database();
  const [clients, users, audit, keyDates, agency, generator] = await Promise.all([
    listClients(db),
    listUsers(db),
    recentAudit(db),
    serviceKeyDates(db),
    agencyDetails(db),
    mediaGeneratorConfig(db),
  ]);
  const archived = clients.filter((client) => !client.active).length;
  return (
    <PageFrame width="reading" header={<PageHeader title="Admin" />}>
      <Tabs defaultValue={tab !== undefined && TABS.has(tab) ? tab : "clients"} className="flex min-w-0 flex-col gap-4">
        <TabsList aria-label="Admin sections">
          <TabsTrigger value="clients" label="Clients" count={clients.length} />
          <TabsTrigger value="users" label="Users" count={users.length} />
          <TabsTrigger value="keys" label="Service keys" />
          <TabsTrigger value="agency" label="Agency" />
          <TabsTrigger value="audit" label="Audit log" />
        </TabsList>
        <TabsContent value="clients">
          <Card aria-labelledby="clients-title">
            <CardHeader
              titleId="clients-title"
              title="Clients"
              meta={`${clients.length - archived} active, ${archived} archived`}
              actions={<AddClientDialog />}
            />
            {clients.length === 0 ? (
              <EmptyState title="No clients yet">
                Add a client to create its data schemas, checks and agent access.
              </EmptyState>
            ) : (
              <CardFlush>
                <Table minWidth={560}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead identity>Client</TableHead>
                      <TableHead>Client ID</TableHead>
                      <TableHead>Time zone</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead>
                        <span className="sr-only">Actions</span>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {clients.map((client) => (
                      <TableRow key={client.id}>
                        <TableCell identity className="truncate" title={client.name}>
                          {client.name}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Text variant="code">{client.id}</Text>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{client.timezone}</TableCell>
                        <TableCell>
                          <ClientStatus active={client.active} />
                        </TableCell>
                        <TableCell className="w-0 py-0">
                          {client.active ? <ClientRowMenu id={client.id} name={client.name} /> : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardFlush>
            )}
          </Card>
        </TabsContent>
        <TabsContent value="users">
          <Card aria-labelledby="users-title">
            <CardHeader titleId="users-title" title="Users" actions={<InviteUserDialog />} />
            <CardFlush>
              <Table minWidth={560}>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead identity>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.map((user) => (
                    <TableRow key={user.id}>
                      <TableCell identity className="truncate" title={user.name}>
                        {user.name}
                      </TableCell>
                      <TableCell className="max-w-[240px] truncate" title={user.email}>
                        {user.email}
                      </TableCell>
                      <TableCell>{roleLabels[user.role]}</TableCell>
                      <TableCell>
                        {user.active ? <Badge tone="positive">Active</Badge> : <Badge tone="neutral">Inactive</Badge>}
                      </TableCell>
                      <TableCell className="w-0 py-0 whitespace-nowrap">
                        {user.id === viewer.user.id ? (
                          <Text variant="caption" tone="secondary">
                            You
                          </Text>
                        ) : (
                          <UserRowMenu id={user.id} name={user.name} role={user.role} active={user.active} />
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardFlush>
          </Card>
        </TabsContent>
        <TabsContent value="keys">
          <div className="flex flex-col gap-4">
            <ServiceKeys setOn={keyDates} />
            <AiVideos config={generator} />
          </div>
        </TabsContent>
        <TabsContent value="agency">
          <AgencyCard agency={agencyView(agency)} />
        </TabsContent>
        <TabsContent value="audit">
          <Card aria-labelledby="audit-title">
            <CardHeader titleId="audit-title" title="Audit log" meta={`Latest ${audit.length} changes · IST`} />
            {audit.length === 0 ? (
              <EmptyState title="No changes yet">
                Every change made in the Console is listed here with who made it.
              </EmptyState>
            ) : (
              <CardFlush>
                <Table minWidth={640}>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>When</TableHead>
                      <TableHead>Who</TableHead>
                      <TableHead>What</TableHead>
                      <TableHead identity>Target</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {audit.map((entry) => (
                      <TableRow key={entry.id}>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {formatLocalDateTime(entry.at, DEFAULT_TIMEZONE)}
                        </TableCell>
                        <TableCell className="max-w-[240px] truncate" title={entry.actor}>
                          {entry.actor}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <Text variant="code">{entry.verb}</Text>
                        </TableCell>
                        <TableCell identity className="truncate" title={entry.target}>
                          <Text variant="code">{entry.target}</Text>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardFlush>
            )}
          </Card>
        </TabsContent>
      </Tabs>
    </PageFrame>
  );
}

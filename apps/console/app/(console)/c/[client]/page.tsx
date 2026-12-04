import { Card, CardBody, CardHeader, PageFrame, PageHeader, Text } from "@citeladder/ui";
import type { Metadata } from "next";
import { requireClient } from "@/lib/clients";

export const metadata: Metadata = { title: "Home" };

export default async function ClientHomePage({ params }: Readonly<PageProps<"/c/[client]">>) {
  const client = await requireClient((await params).client);
  const facts = [
    { label: "Client ID", value: <Text variant="code">{client.id}</Text> },
    { label: "Time zone", value: client.timezone },
    { label: "Open Actions", value: client.open.toLocaleString("en-IN") },
  ];
  return (
    <PageFrame header={<PageHeader title="Home" crumbs={[{ label: client.name }]} />}>
      <Card>
        <CardHeader title="Client details" />
        <CardBody>
          <dl className="m-0 grid grid-cols-1 gap-4 sm:grid-cols-3">
            {facts.map((fact) => (
              <div key={fact.label} className="flex min-w-0 flex-col gap-1">
                <Text as="dt" tone="secondary">
                  {fact.label}
                </Text>
                <Text as="dd" variant="label" className="m-0 min-w-0 truncate">
                  {fact.value}
                </Text>
              </div>
            ))}
          </dl>
        </CardBody>
      </Card>
    </PageFrame>
  );
}

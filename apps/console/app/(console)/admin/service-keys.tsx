import { DEFAULT_TIMEZONE, SERVICE_KEY_SECRET, SERVICE_KEYS, type ServiceKey } from "@citeladder/core";
import {
  Absence,
  Badge,
  Card,
  CardFlush,
  CardHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@citeladder/ui";
import { shortDate } from "@/lib/settings";
import { ServiceKeyDialog, ServiceKeyMenu } from "./admin-actions";

const SERVICE: Readonly<Record<ServiceKey, { readonly name: string; readonly use: string; readonly help: string }>> = {
  searchapi: {
    name: "SearchApi",
    use: "Competitor ads that run in India",
    help: "From your SearchApi account. It is a paid service, and Meta's terms restrict automated collection of its ads.",
  },
};

export function ServiceKeys({ setOn }: Readonly<{ setOn: ReadonlyMap<string, Date> }>) {
  return (
    <Card aria-labelledby="keys-title">
      <CardHeader titleId="keys-title" title="Service keys" meta="Used for every client" />
      <CardFlush>
        <Table minWidth={560}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead identity>Service</TableHead>
              <TableHead>Used for</TableHead>
              <TableHead>Key</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SERVICE_KEYS.map((service) => {
              const { name, use, help } = SERVICE[service];
              const at = setOn.get(SERVICE_KEY_SECRET[service]);
              return (
                <TableRow key={service}>
                  <TableCell identity>{name}</TableCell>
                  <TableCell className="whitespace-nowrap">{use}</TableCell>
                  <TableCell className="whitespace-nowrap">
                    {at === undefined ? (
                      <Absence reason="not_set" />
                    ) : (
                      <Badge tone="positive">Set on {shortDate(at, DEFAULT_TIMEZONE)}</Badge>
                    )}
                  </TableCell>
                  <TableCell className="w-0 py-0 whitespace-nowrap">
                    <span className="flex items-center justify-end gap-2">
                      <ServiceKeyDialog service={service} name={name} help={help} stored={at !== undefined} />
                      {at === undefined ? null : <ServiceKeyMenu service={service} name={name} />}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

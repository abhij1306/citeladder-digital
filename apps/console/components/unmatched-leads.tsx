import { Card, CardHeader, EmptyState } from "@citeladder/ui";
import { formatCount } from "@/lib/insights";
import type { LeadsView } from "@/lib/leads";
import { CountList } from "./count-list";

export function UnmatchedLeads({ unmatched }: Readonly<{ unmatched: LeadsView["unmatched"] }>) {
  return (
    <Card aria-labelledby="lead-unmatched">
      <CardHeader
        titleId="lead-unmatched"
        title="Leads with no channel"
        meta={unmatched.total === 0 ? undefined : formatCount(unmatched.total)}
      />
      {unmatched.rows.length === 0 ? (
        <EmptyState title="Every lead matched">Each lead in these dates matched a channel.</EmptyState>
      ) : (
        <CountList rows={unmatched.rows.map((row) => ({ key: row.key, label: row.label, count: row.leads }))} />
      )}
    </Card>
  );
}

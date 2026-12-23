import {
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowLink,
  Value,
} from "@citeladder/ui";
import Link from "next/link";
import type { HomeView } from "@/lib/home";

const REVIEW_HEADS = [
  { label: "Priority" },
  { label: "Action" },
  { label: "Check", className: "max-md:hidden" },
  { label: "Estimated impact a month" },
];

function HiddenHead({
  heads,
}: Readonly<{ heads: readonly { readonly label: string; readonly className?: string }[] }>) {
  return (
    <TableHeader className="sr-only">
      <TableRow>
        {heads.map((head) => (
          <TableHead key={head.label} className={head.className}>
            {head.label}
          </TableHead>
        ))}
      </TableRow>
    </TableHeader>
  );
}

export function ReviewCard({ clientId, review }: Readonly<{ clientId: string; review: HomeView["review"] }>) {
  return (
    <Card aria-labelledby="home-review" className="xl:col-span-2">
      <CardHeader
        titleId="home-review"
        title="AI found this week"
        meta={review.open === 0 ? undefined : review.meta}
        actions={
          review.open === 0 ? undefined : (
            <Button asChild>
              <Link href={`/c/${clientId}/actions`}>Review all</Link>
            </Button>
          )
        }
      />
      {review.open === 0 ? (
        <EmptyState title="Nothing to review">
          The checks found nothing to change at their last run. New Actions appear here after the next run.
        </EmptyState>
      ) : (
        <CardFlush>
          <Table>
            <HiddenHead heads={REVIEW_HEADS} />
            <TableBody>
              {review.top.map((action) => (
                <TableRow key={action.id}>
                  <TableCell className="w-0">
                    <Badge tone={action.priority.tone}>{action.priority.word}</Badge>
                  </TableCell>
                  <TableCell identity>
                    <TableRowLink href={`/c/${clientId}/actions/${action.id}`}>{action.title}</TableRowLink>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground max-md:hidden">
                    {action.check}
                  </TableCell>
                  <TableCell numeric className="font-medium">
                    <Value value={action.impact} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

type RunningCardProps = Readonly<{ rows: HomeView["running"]; result: string; meta: string }>;

export function RunningCard({ rows, result, meta }: RunningCardProps) {
  return (
    <Card aria-labelledby="home-running">
      <CardHeader titleId="home-running" title="Running now" meta={meta} />
      {rows.length === 0 ? (
        <EmptyState title="Nothing is live">Live campaigns and flows appear here.</EmptyState>
      ) : (
        <CardFlush>
          <Table>
            <HiddenHead heads={[{ label: "Channel" }, { label: "Campaign" }, { label: result }]} />
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.key}>
                  <TableCell className="w-0">
                    <Badge tone="neutral">{row.channel}</Badge>
                  </TableCell>
                  <TableCell identity>
                    <span className="block truncate" title={row.name}>
                      {row.name}
                    </span>
                  </TableCell>
                  <TableCell numeric className="font-medium">
                    <Value value={row.result} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardFlush>
      )}
    </Card>
  );
}

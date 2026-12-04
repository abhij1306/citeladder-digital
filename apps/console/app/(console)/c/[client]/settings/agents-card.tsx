"use client";

import type { CheckKey, RunStatus } from "@citeladder/core";
import {
  Absence,
  Badge,
  Button,
  Card,
  CardFlush,
  CardHeader,
  cn,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import { failureText, sendJson } from "@/lib/send-json";
import { RUN_STATUS_WORDS } from "@/lib/settings";

export type AgentView = {
  readonly checkKey: CheckKey;
  readonly name: string;
  readonly reads: string;
  readonly schedule: string;
  readonly lastRun: { readonly date: string; readonly status: RunStatus } | null;
  readonly actions: number;
  readonly accepted: number;
  readonly cost: string;
  readonly enabled: boolean;
};

type Notice = { readonly tone: "done" | "problem"; readonly text: string };
type Toggle = { readonly checkKey: CheckKey; readonly enabled: boolean };

const count = (value: number) => value.toLocaleString("en-IN");

function LastRun({ run }: Readonly<{ run: AgentView["lastRun"] }>) {
  if (run === null) {
    return <Text tone="secondary">Not run yet</Text>;
  }
  if (run.status === "running") {
    return (
      <span className="inline-flex items-center gap-2">
        <span aria-hidden className="live-mark size-2 shrink-0 rounded-full bg-accent" />
        <Text>{RUN_STATUS_WORDS.running}</Text>
      </span>
    );
  }
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <Text className="tabular-nums">{run.date}</Text>
      {run.status === "ok" ? null : (
        <Badge tone={run.status === "failed" ? "negative" : "warning"}>{RUN_STATUS_WORDS[run.status]}</Badge>
      )}
    </span>
  );
}

export function AgentsCard({
  clientId,
  agents,
  canToggle,
}: Readonly<{ clientId: string; agents: readonly AgentView[]; canToggle: boolean }>) {
  const router = useRouter();
  const [notice, setNotice] = useState<Notice | undefined>();
  const [pending, startTransition] = useTransition();
  const [shown, showToggle] = useOptimistic(agents, (rows, toggle: Toggle) =>
    rows.map((row) => (row.checkKey === toggle.checkKey ? { ...row, enabled: toggle.enabled } : row)),
  );

  const toggle = (row: AgentView, enabled: boolean) => {
    setNotice(undefined);
    startTransition(async () => {
      showToggle({ checkKey: row.checkKey, enabled });
      const sent = await sendJson({
        url: `/api/c/${clientId}/checks/${row.checkKey}`,
        method: "PATCH",
        body: { enabled },
      });
      if (sent.kind !== "ok") {
        setNotice({ tone: "problem", text: failureText(sent) });
        return;
      }
      setNotice({
        tone: "done",
        text: enabled
          ? `${row.name} is on and runs on its schedule.`
          : `${row.name} is off. It will not run until it is turned on.`,
      });
      router.refresh();
    });
  };

  const runNow = (row: AgentView) => {
    setNotice(undefined);
    startTransition(async () => {
      const sent = await sendJson({ url: `/api/c/${clientId}/runs`, method: "POST", body: { checks: [row.checkKey] } });
      if (sent.kind !== "ok") {
        setNotice({ tone: "problem", text: failureText(sent) });
        return;
      }
      setNotice({ tone: "done", text: `${row.name} is queued. Its run shows here once the worker starts it.` });
      router.refresh();
    });
  };

  return (
    <Card aria-labelledby="agents-title">
      <CardHeader
        titleId="agents-title"
        title="Agents"
        meta="Claude via Managed Agents · read-only data access · every Action needs approval"
      />
      <Text as="p" role="status" className={cn("m-0 px-4", notice?.tone === "done" ? "pt-2" : "sr-only")}>
        {notice?.tone === "done" ? notice.text : null}
      </Text>
      <Text
        as="p"
        role="alert"
        className={cn("m-0 px-4 text-negative", notice?.tone === "problem" ? "pt-2" : "sr-only")}
      >
        {notice?.tone === "problem" ? notice.text : null}
      </Text>
      <CardFlush>
        <Table minWidth={980}>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="min-w-[160px]">Check</TableHead>
              <TableHead identity>Reads</TableHead>
              <TableHead>Schedule</TableHead>
              <TableHead>Last run</TableHead>
              <TableHead numeric>Actions, 30 days</TableHead>
              <TableHead numeric>Accepted</TableHead>
              <TableHead numeric>Cost, 30 days</TableHead>
              <TableHead>On</TableHead>
              <TableHead>
                <span className="sr-only">Run</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((row) => (
              <TableRow key={row.checkKey}>
                <TableCell className="whitespace-nowrap">
                  <Text variant="label">{row.name}</Text>
                </TableCell>
                <TableCell identity className="truncate" title={row.reads}>
                  <Text tone="secondary">{row.reads}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <Text tone="secondary">{row.schedule}</Text>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  <LastRun run={row.lastRun} />
                </TableCell>
                <TableCell numeric>{count(row.actions)}</TableCell>
                <TableCell numeric>
                  {row.actions === 0 ? (
                    <Absence reason="not_applicable" />
                  ) : (
                    `${count(row.accepted)} of ${count(row.actions)}`
                  )}
                </TableCell>
                <TableCell numeric>{row.cost}</TableCell>
                <TableCell>
                  <Switch
                    aria-label={row.name}
                    title={canToggle ? undefined : "Only admins turn checks on or off"}
                    checked={row.enabled}
                    disabled={!canToggle || pending}
                    onCheckedChange={(enabled) => toggle(row, enabled)}
                  />
                </TableCell>
                <TableCell>
                  <Button
                    size="sm"
                    title={row.enabled ? undefined : "Turn the check on to run it"}
                    disabled={!row.enabled || pending || row.lastRun?.status === "running"}
                    onClick={() => runNow(row)}
                  >
                    Run now<span className="sr-only"> for {row.name}</span>
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardFlush>
    </Card>
  );
}

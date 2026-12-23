"use client";

import {
  Absence,
  Badge,
  Button,
  Card,
  CardBody,
  CardFlush,
  CardHeader,
  cn,
  Field,
  PageFrame,
  PageHeader,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Text,
} from "@citeladder/ui";
import { formatInrCell, formatInrCompact } from "@citeladder/core";
import { ExternalLink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { PeriodFilter } from "@/components/period-filter";
import { inputValue, paramError, paramSchema, type ParamSpec } from "@/lib/flow-params";
import { entered, flowPath, flowResults, type StepView } from "@/lib/flows";
import type { InsightWindow } from "@/lib/insights";
import {
  awaitsWorker,
  freshKey,
  keyForChange,
  outcomeNotice,
  sendWrite,
  writeFailureText,
  type Notice,
} from "@/lib/send-write";
import { screenMeta } from "@/lib/screen-meta";

export type FlowScreenProps = {
  readonly client: { readonly id: string; readonly name: string };
  readonly flow: {
    readonly ref: string;
    readonly name: string;
    readonly active: boolean;
    readonly params: Readonly<Record<string, unknown>>;
    readonly canvas: string | null;
  };
  readonly steps: readonly StepView[];
  readonly period: { readonly window: InsightWindow; readonly today: string };
};

type Errors = Readonly<Record<string, string>>;

const FORM_ID = "flow-params";
const MESSAGE_KINDS = new Set(["WhatsApp", "Email", "Ads"]);
const count = (value: number) => value.toLocaleString("en-IN");

function firstSelected(steps: readonly StepView[]): string | undefined {
  return (steps.find((view) => MESSAGE_KINDS.has(view.kind)) ?? steps[0])?.id;
}

function StepList({
  steps,
  selected,
  onSelect,
}: Readonly<{ steps: readonly StepView[]; selected: string | undefined; onSelect: (id: string) => void }>) {
  return (
    <ol aria-label="Steps" className="m-0 flex list-none flex-col p-0">
      {steps.map((view, index) => (
        <li key={view.id} className="flex flex-col items-stretch">
          {index > 0 ? <span aria-hidden className="ml-6 block h-4 w-px bg-border" /> : null}
          <button
            type="button"
            aria-pressed={view.id === selected}
            onClick={() => onSelect(view.id)}
            className={cn(
              "flex min-h-10 w-full min-w-0 items-center gap-3 border px-3 py-2 text-left",
              view.id === selected ? "bg-muted" : "bg-card hover:bg-muted/60",
            )}
          >
            <Text variant="caption-strong" tone="secondary" className="w-20 shrink-0">
              {view.kind}
            </Text>
            <span className="flex min-w-0 flex-1 flex-col">
              <Text variant="label" className="truncate">
                {view.title}
              </Text>
              {view.sub === "" ? null : (
                <Text variant="caption" tone="secondary" className="truncate">
                  {view.sub}
                </Text>
              )}
            </span>
            {view.count === null ? null : (
              <Text tone="secondary" className="shrink-0 tabular-nums">
                {count(view.count.value)} {view.count.word}
              </Text>
            )}
          </button>
        </li>
      ))}
    </ol>
  );
}

function StepSettings({
  view,
  params,
  errors,
  hidden,
}: Readonly<{ view: StepView; params: FlowScreenProps["flow"]["params"]; errors: Errors; hidden: boolean }>) {
  return (
    <div hidden={hidden} className="flex flex-col gap-4">
      {view.facts.length === 0 && view.edits.length === 0 ? (
        <Text as="p" tone="secondary" className="m-0">
          This step has no settings.
        </Text>
      ) : null}
      {view.facts.length === 0 ? null : (
        <dl className="m-0 flex flex-col gap-2">
          {view.facts.map((fact) => (
            <div key={fact.label} className="flex min-w-0 items-baseline justify-between gap-4">
              <Text as="dt" tone="secondary">
                {fact.label}
              </Text>
              <Text as="dd" className="m-0 min-w-0 truncate text-right">
                {fact.value ?? <Absence reason="not_set" />}
              </Text>
            </div>
          ))}
        </dl>
      )}
      {view.edits.map((spec) => (
        <Field
          key={spec.key}
          id={`flow-${spec.key}`}
          name={spec.key}
          label={spec.label}
          inputMode={spec.kind === "code" ? "text" : "decimal"}
          autoComplete="off"
          defaultValue={inputValue(spec, params[spec.key])}
          error={errors[spec.key]}
        />
      ))}
    </div>
  );
}

function editsOf(steps: readonly StepView[]): Map<string, { spec: ParamSpec; step: string }> {
  return new Map(steps.flatMap((view) => view.edits.map((spec) => [spec.key, { spec, step: view.id }] as const)));
}

export function FlowScreen({ client, flow, steps, period }: Readonly<FlowScreenProps>) {
  const router = useRouter();
  const [selected, setSelected] = useState(() => firstSelected(steps));
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<Notice | undefined>();
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState(freshKey);
  const edits = editsOf(steps);
  const current = steps.find((view) => view.id === selected);
  const sends = steps.flatMap((view) =>
    MESSAGE_KINDS.has(view.kind) && view.count !== null
      ? [{ id: view.id, reached: view.count.value, orders: view.orders, revenuePaise: view.revenuePaise }]
      : [],
  );
  const results = flowResults(steps);
  const enteredCount = entered(steps);
  const enteredText = enteredCount === null ? null : count(enteredCount);
  const url = `/api/c/${client.id}/flows/${encodeURIComponent(flow.ref)}`;

  const send = async (change: Record<string, unknown>) => {
    setBusy(true);
    setNotice(undefined);
    const used = keyForChange(held, change);
    const sent = await sendWrite({ url, method: "PATCH", body: { ...change, key: used.key } });
    setBusy(false);
    setHeld(awaitsWorker(sent) ? used : freshKey());
    if (sent.kind !== "outcome") {
      setNotice({ tone: "problem", text: writeFailureText(sent) });
      return;
    }
    const outcome = outcomeNotice(sent.outcome, "n8n");
    setNotice(outcome ?? { tone: "done", text: "Saved in n8n." });
    if (outcome?.tone !== "problem") router.refresh();
  };

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const parsed = [...edits.entries()].map(([name, edit]) => ({
      name,
      edit,
      result: paramSchema(edit.spec).safeParse(form.get(name)),
    }));
    const invalid = parsed.filter((entry) => !entry.result.success);
    if (invalid.length > 0) {
      const first = invalid[0];
      flushSync(() => {
        setErrors(Object.fromEntries(invalid.map((entry) => [entry.name, paramError(entry.edit.spec)])));
        if (first !== undefined) setSelected(first.edit.step);
      });
      if (first !== undefined) document.getElementById(`flow-${first.name}`)?.focus();
      return;
    }
    setErrors({});
    const changed = parsed.flatMap((entry) =>
      entry.result.success && entry.result.data !== flow.params[entry.name]
        ? [[entry.name, entry.result.data] as const]
        : [],
    );
    if (changed.length === 0) {
      setNotice({ tone: "done", text: "Nothing changed, so nothing was saved." });
      return;
    }
    await send({
      kind: "params",
      expected: Object.fromEntries(changed.map(([name]) => [name, flow.params[name]])),
      params: Object.fromEntries(changed),
    });
  };

  return (
    <PageFrame
      header={
        <PageHeader
          title={flow.name}
          crumbs={[
            { label: client.name, href: `/c/${client.id}` },
            { label: "Flows", href: `/c/${client.id}/flows?period=${period.window.param}` },
          ]}
          meta={
            <span className="inline-flex min-w-0 items-center gap-2">
              {flow.active ? <Badge tone="positive">Live</Badge> : <Badge tone="neutral">Paused</Badge>}
              <span className="min-w-0 truncate">{screenMeta(client)}</span>
            </span>
          }
          actions={
            <>
              <PeriodFilter path={flowPath(client.id, flow.ref)} window={period.window} today={period.today} />
              <Button disabled={busy} onClick={() => send({ kind: "active", active: !flow.active })}>
                {flow.active ? "Pause" : "Turn on"}
              </Button>
              <Button type="submit" form={FORM_ID} variant="primary" disabled={busy || edits.size === 0}>
                Save changes
              </Button>
              {flow.canvas === null ? null : (
                <Button asChild>
                  <a href={flow.canvas} target="_blank" rel="noreferrer">
                    Open in n8n
                    <ExternalLink aria-hidden />
                  </a>
                </Button>
              )}
            </>
          }
        />
      }
    >
      {notice === undefined ? null : (
        <Text
          as="p"
          role={notice.tone === "problem" ? "alert" : "status"}
          className={cn("m-0", notice.tone === "problem" && "text-negative")}
        >
          {notice.text}
        </Text>
      )}
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 min-[1280px]:grid-cols-3">
        <Card aria-labelledby="steps-title" className="min-[1280px]:col-span-2">
          <CardHeader titleId="steps-title" title="Steps" meta={period.window.label} />
          <CardBody>
            <StepList steps={steps} selected={selected} onSelect={setSelected} />
          </CardBody>
        </Card>
        <div className="flex min-w-0 flex-col gap-4">
          <Card aria-labelledby="results-title">
            <CardHeader titleId="results-title" title="Results" meta={period.window.label} />
            <CardBody>
              <dl className="m-0 grid grid-cols-3 gap-4">
                {[
                  { label: "Entered", value: enteredText },
                  { label: "Ordered", value: count(results.orders) },
                  { label: "Revenue", value: formatInrCompact(results.revenuePaise) },
                ].map((figure) => (
                  <div key={figure.label} className="flex min-w-0 flex-col gap-1">
                    <Text as="dt" tone="secondary" className="truncate">
                      {figure.label}
                    </Text>
                    <Text as="dd" variant="figure" className="m-0">
                      {figure.value ?? <Absence reason="not_measured" />}
                    </Text>
                  </div>
                ))}
              </dl>
            </CardBody>
          </Card>
          <Card aria-labelledby="step-title">
            <CardHeader titleId="step-title" title={current === undefined ? "Step" : `Step: ${current.id}`} />
            <CardBody>
              <form id={FORM_ID} noValidate onSubmit={save} className="m-0">
                {steps.map((view) => (
                  <StepSettings
                    key={view.id}
                    view={view}
                    params={flow.params}
                    errors={errors}
                    hidden={view.id !== selected}
                  />
                ))}
              </form>
            </CardBody>
          </Card>
          <Card aria-labelledby="by-step-title">
            <CardHeader titleId="by-step-title" title="Results by step" />
            <CardFlush>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead identity>Step</TableHead>
                    <TableHead numeric>Reached</TableHead>
                    <TableHead numeric>Orders</TableHead>
                    <TableHead numeric>Revenue</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {sends.map((row) => (
                    <TableRow key={row.id}>
                      <TableCell identity className="truncate" title={row.id}>
                        {row.id}
                      </TableCell>
                      <TableCell numeric>{count(row.reached)}</TableCell>
                      <TableCell numeric>{count(row.orders)}</TableCell>
                      <TableCell numeric>{formatInrCell(row.revenuePaise)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardFlush>
          </Card>
        </div>
      </div>
    </PageFrame>
  );
}

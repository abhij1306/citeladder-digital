"use client";

import {
  GOAL_METRIC_SPECS,
  LIMITS,
  newPlanItemSchema,
  PLAN_STATUSES,
  planChangeSchema,
  type GoalMetric,
} from "@citeladder/core";
import {
  Button,
  Choice,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  SelectField,
  Text,
  TextAreaField,
} from "@citeladder/ui";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import type { PlanDraft } from "@/lib/plan";
import { PLAN_STATUS_LOOK } from "@/lib/plan-status";
import { failureText, sendJson } from "@/lib/send-json";

const INVALID: Readonly<Record<string, string>> = {
  title: `Say what the work is, in up to ${LIMITS.actionTitleChars} characters.`,
  actionId: "Choose an Action.",
  dueOn: "Choose a date.",
  doneOn: "Choose the day it was finished.",
  why: `Use up to ${LIMITS.planTextChars} characters.`,
  outcome: `Use up to ${LIMITS.planTextChars} characters.`,
};

const ADD_TO_PLAN_ID = "add-to-plan";

type PlannableAction = { readonly id: string; readonly title: string };

type PlanFormProps = {
  readonly target:
    | { readonly kind: "new"; readonly url: string; readonly actions: readonly PlannableAction[] }
    | { readonly kind: "edit"; readonly url: string };
  readonly draft: PlanDraft;
  readonly metrics: readonly GoalMetric[];
};

function KindChoice({
  kind,
  choose,
}: Readonly<{ kind: PlanDraft["kind"]; choose: (kind: PlanDraft["kind"]) => void }>) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
      <Text as="legend" variant="label" className="p-0">
        What to add
      </Text>
      <div className="flex flex-wrap gap-x-4">
        <Choice
          name="kind"
          value="action"
          label="An Action"
          checked={kind === "action"}
          onChange={() => choose("action")}
        />
        <Choice name="kind" value="work" label="Other work" checked={kind === "work"} onChange={() => choose("work")} />
      </div>
    </fieldset>
  );
}

function WorkStatus({
  draft,
  errorOf,
}: Readonly<{ draft: PlanDraft; errorOf: (field: string) => string | undefined }>) {
  const [status, setStatus] = useState<string>(draft.status);
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SelectField
          id="plan-status"
          name="status"
          label="Status"
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          {PLAN_STATUSES.map((status) => (
            <option key={status} value={status}>
              {PLAN_STATUS_LOOK[status].word}
            </option>
          ))}
        </SelectField>
        {status === "done" ? (
          <Field
            id="plan-done"
            name="doneOn"
            label="Finished on"
            type="date"
            defaultValue={draft.doneOn}
            error={errorOf("doneOn")}
          />
        ) : null}
      </div>
      <TextAreaField
        id="plan-outcome"
        name="outcome"
        label="Result (optional, shown in the client report)"
        rows={2}
        defaultValue={draft.outcome}
        error={errorOf("outcome")}
      />
    </>
  );
}

function PlanForm({ target, draft, metrics, done }: Readonly<PlanFormProps & { done: () => void }>) {
  const router = useRouter();
  const choices = target.kind === "new" ? target.actions : [];
  const [kind, setKind] = useState(target.kind === "new" && choices.length > 0 ? "action" : draft.kind);
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [notice, setNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const actionLabel = choices.length < LIMITS.planRows ? "Action" : `Action (the top ${LIMITS.planRows} by impact)`;
  const errorOf = (field: string) => (errors.includes(field) ? INVALID[field] : undefined);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const typed = Object.fromEntries(new FormData(form));
    const schema = target.kind === "new" ? newPlanItemSchema : planChangeSchema;
    const parsed = schema.safeParse({
      ...typed,
      kind,
      doneOn: typed["doneOn"] ?? null,
      metric: typed["metric"] === "" ? null : typed["metric"],
    });
    setNotice(undefined);
    if (!parsed.success) {
      const fields = parsed.error.issues.map((issue) => String(issue.path[0]));
      setErrors(fields);
      form.querySelector<HTMLElement>(fields.map((field) => `[name="${field}"]`).join(", "))?.focus();
      return;
    }
    setErrors([]);
    setBusy(true);
    const sent = await sendJson({
      url: target.url,
      method: target.kind === "new" ? "POST" : "PATCH",
      body: parsed.data,
    });
    setBusy(false);
    if (sent.kind !== "ok") {
      setNotice(failureText(sent));
      return;
    }
    done();
    router.refresh();
  };

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      {choices.length === 0 ? null : <KindChoice kind={kind} choose={setKind} />}
      {kind === "action" && target.kind === "new" ? (
        <SelectField id="plan-action" name="actionId" label={actionLabel} defaultValue="" error={errorOf("actionId")}>
          <option value="">Choose an Action</option>
          {choices.map((action) => (
            <option key={action.id} value={action.id}>
              {action.title}
            </option>
          ))}
        </SelectField>
      ) : null}
      {kind === "work" ? (
        <Field
          id="plan-title"
          name="title"
          label="Work"
          defaultValue={draft.title}
          autoComplete="off"
          error={errorOf("title")}
        />
      ) : null}
      <TextAreaField
        id="plan-why"
        name="why"
        label="Why (optional)"
        rows={2}
        defaultValue={draft.why}
        error={errorOf("why")}
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <SelectField id="plan-metric" name="metric" label="Goal it helps" defaultValue={draft.metric}>
          <option value="">No single goal</option>
          {metrics.map((metric) => (
            <option key={metric} value={metric}>
              {GOAL_METRIC_SPECS[metric].label}
            </option>
          ))}
        </SelectField>
        <Field id="plan-due" name="dueOn" label="Due" type="date" defaultValue={draft.dueOn} error={errorOf("dueOn")} />
      </div>
      {kind === "work" ? <WorkStatus draft={draft} errorOf={errorOf} /> : null}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          {target.kind === "new" ? "Add to plan" : "Save"}
        </Button>
      </div>
    </form>
  );
}

export function AddToPlan({
  url,
  actions,
  draft,
  metrics,
}: Readonly<{
  url: string;
  actions: readonly PlannableAction[];
  draft: PlanDraft;
  metrics: readonly GoalMetric[];
}>) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button id={ADD_TO_PLAN_ID}>Add to plan</Button>
      </DialogTrigger>
      <DialogContent title="Add to plan">
        <PlanForm target={{ kind: "new", url, actions }} draft={draft} metrics={metrics} done={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

export function PlanRowMenu({
  url,
  draft,
  metrics,
}: Readonly<{ url: string; draft: PlanDraft; metrics: readonly GoalMetric[] }>) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const removed = useRef(false);
  const [view, setView] = useState<"closed" | "edit" | "remove">("closed");
  const [notice, setNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    const sent = await sendJson({ url, method: "PATCH", body: { kind: "remove" } });
    setBusy(false);
    if (sent.kind !== "ok") {
      setNotice(failureText(sent));
      return;
    }
    removed.current = true;
    setView("closed");
    router.refresh();
  };
  const show = (next: "edit" | "remove") => {
    setNotice(undefined);
    setView(next);
  };
  const restoreFocus = (event: Event) => {
    event.preventDefault();
    const next = removed.current ? document.getElementById(ADD_TO_PLAN_ID) : trigger.current;
    next?.focus();
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label={`More for ${draft.title}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => show("edit")}>Edit</MenuItem>
          <MenuItem onSelect={() => show("remove")}>Remove from plan</MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={view !== "closed"} onOpenChange={(open) => (open || busy ? undefined : setView("closed"))}>
        {view === "edit" ? (
          <DialogContent
            title="Edit plan item"
            {...(draft.kind === "action" ? { description: draft.title } : {})}
            onCloseAutoFocus={restoreFocus}
          >
            <PlanForm target={{ kind: "edit", url }} draft={draft} metrics={metrics} done={() => setView("closed")} />
          </DialogContent>
        ) : null}
        {view === "remove" ? (
          <DialogContent
            title="Remove from plan?"
            description={
              draft.kind === "action"
                ? `"${draft.title}" leaves the plan. The Action itself stays as it is.`
                : `"${draft.title}" and its notes are deleted.`
            }
            onCloseAutoFocus={restoreFocus}
          >
            {notice === undefined ? null : (
              <Text as="p" role="alert" className="m-0 text-negative">
                {notice}
              </Text>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" disabled={busy}>
                  Cancel
                </Button>
              </DialogClose>
              <Button variant="primary" disabled={busy} onClick={remove}>
                Remove
              </Button>
            </div>
          </DialogContent>
        ) : null}
      </Dialog>
    </>
  );
}

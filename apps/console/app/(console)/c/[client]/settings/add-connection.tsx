"use client";

import { CONNECTION_KINDS, LIMITS, sourceOfKind, type ConnectionKind } from "@citeladder/core";
import { Button, Choice, cn, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { CredentialForm } from "@/components/sources/credential-form";
import { failureText, sendJson } from "@/lib/send-json";
import { CONNECTION_INFO, connectionRequestSchema } from "@/lib/settings";

const STEPS = ["Source", "Account", "Review"] as const;
const DIRECT_STEPS = ["Source", "Account and test"] as const;
type Step = 0 | 1 | 2;

const REF_FIELD = "connection-ref";

const lowerFirst = (label: string) => `${label.charAt(0).toLowerCase()}${label.slice(1)}`;

function StepMarks({ step, names }: Readonly<{ step: Step; names: readonly string[] }>) {
  return (
    <ol aria-label="Steps" className="m-0 flex list-none gap-4 p-0">
      {names.map((name, index) => (
        <li
          key={name}
          aria-current={index === step ? "step" : undefined}
          className={cn("flex h-8 items-center border-b-2 border-transparent", index === step && "border-accent")}
        >
          <Text variant={index === step ? "label" : "body"} tone={index === step ? "primary" : "secondary"}>
            {index + 1}. {name}
          </Text>
        </li>
      ))}
    </ol>
  );
}

type WizardProps = Readonly<{
  clientId: string;
  done: (kind: ConnectionKind) => void;
  setBusy: (busy: boolean) => void;
  close: () => void;
}>;

function Wizard({ clientId, done, setBusy, close }: WizardProps) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(0);
  const [kind, setKind] = useState<ConnectionKind>("shopify");
  const [ref, setRef] = useState("");
  const [refError, setRefError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  const [viaAirbyte, setViaAirbyte] = useState(false);
  const info = CONNECTION_INFO[kind];
  const direct = viaAirbyte ? undefined : sourceOfKind(kind);

  const toReview = () => {
    const parsed = connectionRequestSchema.safeParse({ kind, externalRef: ref });
    if (!parsed.success) {
      setRefError(`Enter the ${lowerFirst(info.refLabel)}, up to ${LIMITS.externalIdBytes} characters.`);
      document.getElementById(REF_FIELD)?.focus();
      return;
    }
    setRefError(undefined);
    setRef(parsed.data.externalRef);
    setStep(2);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (step === 0) {
      setStep(1);
      return;
    }
    if (step === 1) {
      toReview();
      return;
    }
    setNotice(undefined);
    setSending(true);
    setBusy(true);
    const sent = await sendJson({
      url: `/api/c/${clientId}/connections`,
      method: "POST",
      body: { kind, externalRef: ref },
    });
    setSending(false);
    setBusy(false);
    if (sent.kind === "ok") {
      done(kind);
      router.refresh();
      return;
    }
    if (sent.kind === "rejected" && sent.code === "conflict") {
      setStep(1);
      setRefError(`This ${lowerFirst(info.refLabel)} is already connected for this client.`);
      return;
    }
    setNotice(failureText(sent));
  };

  if (step === 1 && direct !== undefined) {
    return (
      <CredentialForm
        clientId={clientId}
        source={direct}
        setBusy={setBusy}
        close={close}
        leave={(sending) => (
          <>
            <Button variant="ghost" disabled={sending} onClick={() => setViaAirbyte(true)}>
              Use Airbyte
            </Button>
            <Button variant="ghost" disabled={sending} onClick={() => setStep(0)}>
              Back
            </Button>
          </>
        )}
      >
        <StepMarks step={step} names={DIRECT_STEPS} />
      </CredentialForm>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <StepMarks step={step} names={direct === undefined ? STEPS : DIRECT_STEPS} />
      {step === 0 ? (
        <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
          <Text as="legend" variant="label" className="p-0">
            Source
          </Text>
          <div className="grid grid-cols-1 min-[420px]:grid-cols-2">
            {CONNECTION_KINDS.map((option) => (
              <Choice
                key={option}
                name="kind"
                value={option}
                label={CONNECTION_INFO[option].source}
                checked={kind === option}
                onChange={() => {
                  setKind(option);
                  setViaAirbyte(false);
                  setRef("");
                  setRefError(undefined);
                }}
              />
            ))}
          </div>
        </fieldset>
      ) : null}
      {step === 1 ? (
        <Field
          id={REF_FIELD}
          name="externalRef"
          label={info.refLabel}
          help={info.refHelp}
          autoComplete="off"
          autoFocus
          value={ref}
          onChange={(event) => setRef(event.currentTarget.value)}
          error={refError}
        />
      ) : null}
      {step === 2 ? (
        <div className="flex flex-col gap-4">
          <dl className="m-0 flex flex-col gap-2">
            {[
              { label: "Source", value: info.source },
              { label: "Through", value: info.through },
              { label: "Access", value: info.access },
              { label: info.refLabel, value: ref },
            ].map((fact) => (
              <div key={fact.label} className="flex min-w-0 items-baseline justify-between gap-4">
                <Text as="dt" tone="secondary" className="shrink-0">
                  {fact.label}
                </Text>
                <Text as="dd" className="m-0 min-w-0 truncate text-right" title={fact.value}>
                  {fact.value}
                </Text>
              </div>
            ))}
          </dl>
          <Text as="p" tone="secondary" className="m-0">
            It starts off. It turns healthy after its first sync, once its credentials are set on the server.
          </Text>
        </div>
      ) : null}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        {step === 0 ? (
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
        ) : (
          <Button variant="ghost" disabled={sending} onClick={() => setStep(step === 2 ? 1 : 0)}>
            Back
          </Button>
        )}
        <Button type="submit" variant="primary" disabled={sending}>
          {step === 2 ? "Add connection" : "Next"}
        </Button>
      </div>
    </form>
  );
}

export function AddConnection({ clientId, allowed }: Readonly<{ clientId: string; allowed: boolean }>) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | undefined>();
  const change = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) router.refresh();
  };
  if (!allowed) {
    return (
      <Button disabled title="Only admins add connections">
        Add connection
      </Button>
    );
  }
  return (
    <>
      <output className="sr-only">{added}</output>
      <Dialog open={open} onOpenChange={change}>
        <DialogTrigger asChild>
          <Button onClick={() => setAdded(undefined)}>Add connection</Button>
        </DialogTrigger>
        <DialogContent title="Add connection" description="Pick the source, then the account this client uses.">
          <Wizard
            clientId={clientId}
            setBusy={setBusy}
            close={() => change(false)}
            done={(kind) => {
              setOpen(false);
              setAdded(`${CONNECTION_INFO[kind].source} added. It is off until its first sync.`);
            }}
          />
        </DialogContent>
      </Dialog>
    </>
  );
}

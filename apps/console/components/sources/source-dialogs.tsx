"use client";

import { Badge, Button, Dialog, DialogClose, DialogContent, DialogTrigger, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { failureText, postJson, sendJson } from "@/lib/send-json";
import { sourcesPath } from "@/lib/source-forms";
import { sourceAnswerSchema, type SourceView, type StoredSource } from "@/lib/source-view";
import { CredentialForm } from "./credential-form";
import { answerText, TestSteps } from "./test-result";

type DialogProps = Readonly<{ clientId: string; view: SourceView; admin: boolean }>;
type Mode = "details" | "replace" | "disconnect";

const cancel = (sending: boolean) => (
  <DialogClose asChild>
    <Button variant="ghost" disabled={sending}>
      Cancel
    </Button>
  </DialogClose>
);

function Facts({ view, stored }: Readonly<{ view: SourceView; stored: StoredSource }>) {
  const facts = [
    { label: "Account", value: stored.account },
    { label: "Credentials", value: `${stored.signIn}, set on ${stored.setOn}` },
    { label: "Data", value: view.status.detail },
    { label: "Last test", value: stored.testedAt ?? "Not tested yet" },
  ];
  return (
    <dl className="m-0 flex flex-col gap-2">
      {facts.map((fact) => (
        <div key={fact.label} className="grid grid-cols-[96px_minmax(0,1fr)] gap-3">
          <Text as="dt" tone="secondary">
            {fact.label}
          </Text>
          <Text as="dd" className="m-0 min-w-0 break-words">
            {fact.value}
          </Text>
        </div>
      ))}
    </dl>
  );
}

function Details({
  clientId,
  view,
  stored,
  admin,
  setMode,
  setBusy,
}: DialogProps & Readonly<{ stored: StoredSource; setMode: (mode: Mode) => void; setBusy: (busy: boolean) => void }>) {
  const router = useRouter();
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const test = async () => {
    setTesting(true);
    setBusy(true);
    setNotice(undefined);
    const sent = await postJson(`${sourcesPath(clientId)}/${view.source}/test`, {}, sourceAnswerSchema);
    setTesting(false);
    setBusy(false);
    setNotice(sent.kind === "ok" ? answerText(sent.data, view.name) : failureText(sent));
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-4">
      <span className="flex">
        <Badge tone={view.status.tone}>{view.status.word}</Badge>
      </span>
      <Facts view={view} stored={stored} />
      {stored.steps.length === 0 ? null : <TestSteps steps={stored.steps} />}
      <Text as="p" role="status" className="m-0 empty:hidden">
        {notice}
      </Text>
      {admin ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={testing} onClick={() => setMode("disconnect")}>
            Disconnect
          </Button>
          <Button disabled={testing} onClick={() => setMode("replace")}>
            Replace credentials
          </Button>
          <Button variant="primary" disabled={testing} onClick={test}>
            {testing ? "Testing" : "Test again"}
          </Button>
        </div>
      ) : (
        <Text as="p" tone="secondary" className="m-0">
          Only admins change or test a connection.
        </Text>
      )}
    </div>
  );
}

function Disconnect({
  clientId,
  view,
  back,
  close,
  setBusy,
}: Readonly<{
  clientId: string;
  view: SourceView;
  back: () => void;
  close: () => void;
  setBusy: (busy: boolean) => void;
}>) {
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const disconnect = async () => {
    setSending(true);
    setBusy(true);
    const sent = await sendJson({
      url: `${sourcesPath(clientId)}/${view.source}/disconnect`,
      method: "POST",
      body: {},
    });
    setSending(false);
    setBusy(false);
    if (sent.kind === "ok") {
      close();
      return;
    }
    setNotice(failureText(sent));
  };
  return (
    <div className="flex flex-col gap-4">
      <Text as="p" className="m-0">
        The stored credentials are deleted and no new data loads. Data that has already loaded stays.
      </Text>
      {view.source === "shopify" ? (
        <Text as="p" className="m-0">
          Flows that Shopify starts also stop, unless a separate webhook secret is set on the server.
        </Text>
      ) : null}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" disabled={sending} onClick={back}>
          Back
        </Button>
        <Button variant="primary" disabled={sending} onClick={disconnect}>
          Disconnect
        </Button>
      </div>
    </div>
  );
}

const TITLE: Readonly<Record<Mode, (name: string) => string>> = {
  details: (name) => `${name} connection`,
  replace: (name) => `Replace ${name} credentials`,
  disconnect: (name) => `Disconnect ${name}?`,
};

export function ManageSource({
  clientId,
  view,
  admin,
  stored,
  size = "md",
}: DialogProps & Readonly<{ stored: StoredSource; size?: "sm" | "md" }>) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>("details");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const change = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (next) setMode("details");
    else router.refresh();
  };
  const close = () => change(false);
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button size={size} aria-label={`Manage ${view.name}`}>
          Manage
        </Button>
      </DialogTrigger>
      <DialogContent title={TITLE[mode](view.name)}>
        {mode === "details" ? (
          <Details clientId={clientId} view={view} stored={stored} admin={admin} setMode={setMode} setBusy={setBusy} />
        ) : null}
        {mode === "replace" ? (
          <CredentialForm
            clientId={clientId}
            source={view.source}
            account={stored.account}
            setBusy={setBusy}
            close={close}
            leave={cancel}
          />
        ) : null}
        {mode === "disconnect" ? (
          <Disconnect clientId={clientId} view={view} back={() => setMode("details")} close={close} setBusy={setBusy} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

export function ConnectSource({ clientId, view, admin, first }: DialogProps & Readonly<{ first: boolean }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  const change = (next: boolean) => {
    if (busy) return;
    setOpen(next);
    if (!next) router.refresh();
  };
  if (!admin) {
    return (
      <Button disabled title="Only admins connect accounts" aria-label={`Connect ${view.name}`}>
        Connect
      </Button>
    );
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button variant={first ? "primary" : "secondary"} aria-label={`Connect ${view.name}`}>
          Connect
        </Button>
      </DialogTrigger>
      <DialogContent title={`Connect ${view.name}`}>
        <CredentialForm
          clientId={clientId}
          source={view.source}
          setBusy={setBusy}
          close={() => change(false)}
          leave={cancel}
        />
      </DialogContent>
    </Dialog>
  );
}

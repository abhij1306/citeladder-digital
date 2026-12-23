"use client";

import { Button, Dialog, DialogClose, DialogContent, DialogTrigger, Text } from "@citeladder/ui";
import Link from "next/link";
import { useState } from "react";
import { briefOutcomeSchema, type BriefOutcome } from "@/lib/brief";
import { notSentText, postJson } from "@/lib/send-json";

type Sent = BriefOutcome | { readonly kind: "unavailable" } | { readonly kind: "failed"; readonly text: string };

const NOT_SENT = "The request was not sent. Check your connection and try again.";

async function requestBrief(clientId: string): Promise<Sent> {
  const answer = await postJson(`/api/c/${clientId}/creatives/brief`, {}, briefOutcomeSchema);
  if (answer.kind === "ok") return answer.data.outcome;
  return answer.kind === "rejected" && answer.code === "unavailable"
    ? { kind: "unavailable" }
    : { kind: "failed", text: notSentText(answer, NOT_SENT) };
}

function Result({ sent, clientId }: Readonly<{ sent: Sent; clientId: string }>) {
  switch (sent.kind) {
    case "open":
      return (
        <Text as="p" role="status" className="m-0">
          A creative brief is already waiting for review.{" "}
          <Link
            href={`/c/${clientId}/actions/${sent.actionId}`}
            prefetch={false}
            className="font-medium text-foreground underline underline-offset-2"
          >
            Review the brief
          </Link>
        </Text>
      );
    case "requested":
      return (
        <Text as="p" role="status" className="m-0">
          Brief requested. The creative fatigue agent is drafting it; it appears in Actions to review when the run ends.
        </Text>
      );
    case "running":
      return (
        <Text as="p" role="status" className="m-0">
          The creative fatigue agent is already running for this client. Its Actions appear to review when the run ends;
          ask again after that if no brief is among them.
        </Text>
      );
    case "disabled":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          The creative fatigue check is turned off for this client, so no brief can be drafted. Turn it on in
          Connections and agents first.
        </Text>
      );
    case "unconfirmed":
      return (
        <Text as="p" role="status" className="m-0">
          The agents did not confirm the request in time; it may still run. Asking again is safe: a waiting request is
          never queued twice.
        </Text>
      );
    case "unavailable":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          The agents did not get the request. Try again in a minute.
        </Text>
      );
    case "failed":
      return (
        <Text as="p" role="alert" className="m-0 text-negative">
          {sent.text}
        </Text>
      );
    default: {
      const unreachable: never = sent;
      return unreachable;
    }
  }
}

function BriefRequest({ clientId }: Readonly<{ clientId: string }>) {
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const draft = async () => {
    setBusy(true);
    setSent(await requestBrief(clientId));
    setBusy(false);
  };
  const done = sent !== null && (sent.kind === "open" || sent.kind === "requested" || sent.kind === "running");
  return (
    <div className="flex flex-col gap-4">
      {sent === null ? null : <Result sent={sent} clientId={clientId} />}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant={done ? "primary" : "ghost"}>{done ? "Done" : "Cancel"}</Button>
        </DialogClose>
        {done ? null : (
          <Button variant="primary" disabled={busy} onClick={draft}>
            Draft brief
          </Button>
        )}
      </div>
    </div>
  );
}

export function DraftBrief({ clientId }: Readonly<{ clientId: string }>) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="primary">Draft a creative brief</Button>
      </DialogTrigger>
      <DialogContent
        title="Draft a creative brief"
        description="The creative fatigue agent reads the last 7 weeks of creative results and drafts a brief as an Action to review. Nothing changes in an ad account."
      >
        <BriefRequest clientId={clientId} />
      </DialogContent>
    </Dialog>
  );
}

"use client";

import { OPEN_ACTION_STATUSES, type ActionStatus } from "@citeladder/core";
import { Button, Text } from "@citeladder/ui";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import { failureText, postJson } from "@/lib/send-json";

type SendFixProps = Readonly<{
  clientId: string;
  findingId: string;
  problem: string;
  sent: { readonly actionId: string; readonly status: ActionStatus } | undefined;
}>;

const OPEN: ReadonlySet<ActionStatus> = new Set(OPEN_ACTION_STATUSES);

export function SendFix({ clientId, findingId, problem, sent }: SendFixProps) {
  const router = useRouter();
  const areaRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | undefined>();
  const send = async () => {
    setBusy(true);
    setNotice(undefined);
    const answer = await postJson(`/api/c/${clientId}/page-findings/${findingId}/action`, {}, z.unknown());
    flushSync(() => setBusy(false));
    if (answer.kind === "ok") {
      areaRef.current?.focus();
      router.refresh();
      return;
    }
    setNotice(failureText(answer, "The problem was not sent. Check your connection and try again."));
    buttonRef.current?.focus();
  };
  const label = busy ? "Sending" : "Send for approval";
  return (
    <div ref={areaRef} tabIndex={-1} className="mt-1 flex flex-wrap items-center gap-3">
      {sent !== undefined && OPEN.has(sent.status) ? (
        <Link
          href={`/c/${clientId}/actions/${sent.actionId}`}
          className="text-sm leading-5 font-medium text-foreground underline underline-offset-2"
        >
          {sent.status === "to_review" ? "Waiting for approval" : "Approved, see the Action"}
        </Link>
      ) : (
        <Button ref={buttonRef} onClick={send} disabled={busy} aria-label={`${label}: ${problem}`}>
          {label}
        </Button>
      )}
      {notice === undefined ? null : (
        <Text as="p" role="alert" variant="caption" className="m-0 text-negative">
          {notice}
        </Text>
      )}
    </div>
  );
}

"use client";

import { Button, Text } from "@citeladder/ui";
import { useState, useTransition } from "react";
import { failureText, sendJson } from "@/lib/send-json";

type Notice = { readonly tone: "done" | "problem"; readonly text: string };

export function RunChecks({ clientId }: Readonly<{ clientId: string }>) {
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice | undefined>();

  const run = () => {
    setNotice(undefined);
    startTransition(async () => {
      const sent = await sendJson({ url: `/api/c/${clientId}/runs`, method: "POST", body: {} });
      setNotice(
        sent.kind === "ok"
          ? { tone: "done", text: "Checks queued. New Actions appear here after they run." }
          : { tone: "problem", text: failureText(sent) },
      );
    });
  };

  return (
    <div className="flex min-w-0 items-center gap-3">
      <Text
        variant="caption"
        role={notice?.tone === "problem" ? "alert" : "status"}
        tone={notice?.tone === "problem" ? "primary" : "secondary"}
        className={notice?.tone === "problem" ? "min-w-0 text-negative" : "min-w-0"}
      >
        {notice?.text}
      </Text>
      <Button variant="primary" onClick={run} disabled={pending} className="shrink-0">
        Run checks now
      </Button>
    </div>
  );
}

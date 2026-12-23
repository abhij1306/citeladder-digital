"use client";

import { Card, CardBody, CardHeader, Switch, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import type { LeadFormStatus } from "@/lib/lead-forms";
import { failureText, sendJson } from "@/lib/send-json";

type LeadFormsCardProps = Readonly<{
  clientId: string;
  enabled: boolean;
  canToggle: boolean;
  status: LeadFormStatus;
}>;

export function LeadFormsCard({ clientId, enabled, canToggle, status }: LeadFormsCardProps) {
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [on, showOn] = useOptimistic(enabled);

  const change = (next: boolean) => {
    setFailure(null);
    startTransition(async () => {
      showOn(next);
      const sent = await sendJson({ url: `/api/c/${clientId}/lead-forms`, method: "PATCH", body: { enabled: next } });
      if (sent.kind !== "ok") {
        setFailure(failureText(sent));
        return;
      }
      router.refresh();
    });
  };

  return (
    <Card aria-labelledby="lead-forms">
      <CardHeader titleId="lead-forms" title="Meta and Google lead forms" />
      <CardBody>
        <div className="flex items-start justify-between gap-4">
          <Text as="p" className="m-0 max-w-prose">
            Every hour, leads from the client&apos;s Meta and Google lead forms are added to the client&apos;s Twenty
            with their campaign. Names, emails and phone numbers go only to Twenty. People already in Twenty with a
            recent deal are skipped, and nobody is opted in to messages. Meta needs a token that also has
            leads_retrieval.
          </Text>
          <Switch
            aria-label="Bring in leads from Meta and Google lead forms"
            title={canToggle ? undefined : "Only admins turn this on or off"}
            checked={on}
            disabled={!canToggle || pending}
            onCheckedChange={change}
          />
        </div>
        <Text as="p" className={`mt-3 mb-0 ${status.tone === "problem" ? "text-negative" : "text-muted-foreground"}`}>
          {status.text}
        </Text>
        <Text as="p" role="alert" className={failure === null ? "sr-only" : "mt-2 mb-0 text-negative"}>
          {failure}
        </Text>
      </CardBody>
    </Card>
  );
}

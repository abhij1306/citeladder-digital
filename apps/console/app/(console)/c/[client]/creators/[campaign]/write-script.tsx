"use client";

import { creatorScriptResultSchema } from "@citeladder/core";
import { Button, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { notSentText, postJson } from "@/lib/send-json";

const outcomeSchema = z.object({
  outcome: z.union([creatorScriptResultSchema, z.object({ kind: z.literal("pending") })]),
});
const NOT_SENT = "The request was not sent. Check your connection and try again.";

export function WriteScript({
  clientId,
  campaignId,
  again,
}: Readonly<{ clientId: string; campaignId: string; again: boolean }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const write = async () => {
    setBusy(true);
    setFailed(null);
    const answer = await postJson(`/api/c/${clientId}/creator-campaigns/${campaignId}/script`, {}, outcomeSchema);
    setBusy(false);
    setFailed(answer.kind === "ok" ? null : notSentText(answer, NOT_SENT));
    router.refresh();
  };
  const idle = again ? "Write a new script" : "Write script with AI";
  return (
    <div className="flex flex-col items-start gap-2">
      <Button disabled={busy} onClick={write}>
        {busy ? "Writing script" : idle}
      </Button>
      {failed === null ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {failed}
        </Text>
      )}
    </div>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { failureText, sendJson, type SendFailure } from "@/lib/send-json";

export type ChangeNotice = { readonly tone: "done" | "problem"; readonly text: string };

type Change = {
  readonly url: string;
  readonly method: "POST" | "PATCH" | "DELETE";
  readonly body: unknown;
  readonly done: string;
  readonly show?: () => void;
  readonly refusal?: (failure: SendFailure) => string | undefined;
};

export function useAlertChange() {
  const router = useRouter();
  const [notice, setNotice] = useState<ChangeNotice | undefined>();
  const [pending, startTransition] = useTransition();
  const change = ({ url, method, body, done, show, refusal }: Change) => {
    setNotice(undefined);
    startTransition(async () => {
      show?.();
      const sent = await sendJson({ url, method, body });
      if (sent.kind !== "ok") {
        setNotice({ tone: "problem", text: refusal?.(sent) ?? failureText(sent) });
        return;
      }
      setNotice({ tone: "done", text: done });
      router.refresh();
    });
  };
  return { notice, pending, change };
}

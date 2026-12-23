"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { z } from "zod";
import { failureText, requestJson, type SendFailure } from "@/lib/send-json";

export type ChangeNotice = { readonly tone: "done" | "problem"; readonly text: string };

type Change = {
  readonly url: string;
  readonly method: "POST" | "PATCH" | "DELETE";
  readonly body: unknown;
  readonly done: string;
  readonly show?: () => void;
  readonly warning?: (answer: unknown) => string | undefined;
  readonly refusal?: (failure: SendFailure) => string | undefined;
};

export function useAlertChange() {
  const router = useRouter();
  const [notice, setNotice] = useState<ChangeNotice | undefined>();
  const [pending, startTransition] = useTransition();
  const change = ({ url, method, body, done, show, warning, refusal }: Change) => {
    setNotice(undefined);
    startTransition(async () => {
      show?.();
      const sent = await requestJson({ url, method, body }, z.unknown());
      if (sent.kind !== "ok") {
        setNotice({ tone: "problem", text: refusal?.(sent) ?? failureText(sent) });
        return;
      }
      const unsure = warning?.(sent.data);
      setNotice(unsure === undefined ? { tone: "done", text: done } : { tone: "problem", text: unsure });
      router.refresh();
    });
  };
  return { notice, pending, change };
}

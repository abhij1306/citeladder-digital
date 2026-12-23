"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Text,
} from "@citeladder/ui";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { z } from "zod";
import { failureText, requestJson } from "@/lib/send-json";

const answerSchema = z.object({ summaryKept: z.boolean() });
const KEPT = "Numbers are up to date. You had edited the summary, so it was kept. Check the figures in it.";

type ReportActionsProps = { readonly url: string; readonly list: string; readonly title: string };

export function ReportActions({ url, list, title }: Readonly<ReportActionsProps>) {
  const router = useRouter();
  const trigger = useRef<HTMLButtonElement>(null);
  const [view, setView] = useState<"closed" | "refresh" | "remove">("closed");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ readonly text: string; readonly done: boolean } | undefined>();
  const show = (next: "refresh" | "remove") => {
    setNotice(undefined);
    setView(next);
  };
  const change = async (kind: "refresh" | "remove") => {
    setBusy(true);
    const sent = await requestJson({ url, method: "PATCH", body: { kind } }, answerSchema);
    setBusy(false);
    if (sent.kind !== "ok") {
      setNotice({ text: failureText(sent), done: false });
      return;
    }
    if (kind === "remove") {
      router.push(list);
      return;
    }
    router.refresh();
    if (sent.data.summaryKept) setNotice({ text: KEPT, done: true });
    else setView("closed");
  };
  const words =
    view === "remove"
      ? { title: "Delete this report?", text: `${title} and its text are deleted.`, action: "Delete" }
      : {
          title: "Refresh the numbers?",
          text: "Results, finished work and next steps are read again. A summary you have not edited is rewritten. Save your changes first, or they are lost.",
          action: "Refresh numbers",
        };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label="More for this report">
            <MoreHorizontal aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={() => show("refresh")}>Refresh numbers</MenuItem>
          <MenuItem onSelect={() => show("remove")}>Delete report</MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={view !== "closed"} onOpenChange={(open) => (open || busy ? undefined : setView("closed"))}>
        {view === "closed" ? null : (
          <DialogContent
            title={words.title}
            description={words.text}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            {notice === undefined ? null : (
              <Text
                as="p"
                role={notice.done ? "status" : "alert"}
                className={notice.done ? "m-0" : "m-0 text-negative"}
              >
                {notice.text}
              </Text>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost" disabled={busy}>
                  {notice?.done === true ? "Close" : "Cancel"}
                </Button>
              </DialogClose>
              {notice?.done === true ? null : (
                <Button variant="primary" disabled={busy} onClick={() => change(view)}>
                  {words.action}
                </Button>
              )}
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

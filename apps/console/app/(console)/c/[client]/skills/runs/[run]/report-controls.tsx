"use client";

import { Button, Menu, MenuContent, MenuItem, MenuTrigger, Text } from "@citeladder/ui";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useState, useSyncExternalStore } from "react";
import { reportPath, runOutcomeSchema } from "@/lib/skill-run";

const POLL_MS = 3_000;
const idle = () => 0;

export function LiveRefresh() {
  const router = useRouter();
  const subscribe = useCallback(() => {
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [router]);
  useSyncExternalStore(subscribe, idle, idle);
  return null;
}

export type RetryProps = {
  readonly clientId: string;
  readonly skillKey: string;
  readonly inputs: unknown;
};

export function RetryRun({ clientId, skillKey, inputs }: Readonly<RetryProps>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>();
  const retry = async () => {
    setBusy(true);
    setProblem(undefined);
    const outcome = await fetch(`/api/c/${clientId}/skills/${skillKey}/runs`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs }),
    })
      .then((response) => response.json())
      .then((body: unknown) => runOutcomeSchema.safeParse(body))
      .catch(() => undefined);
    setBusy(false);
    const data = outcome?.success === true ? outcome.data : undefined;
    if (data !== undefined && "run_id" in data) {
      router.push(reportPath(clientId, data.run_id));
      return;
    }
    setProblem(
      data !== undefined && "refused" in data
        ? data.refused.message
        : "The run was not started. Check your connection and try again.",
    );
  };
  return (
    <div className="flex min-w-0 items-center gap-3">
      {problem === undefined ? null : (
        <Text variant="caption" role="alert" className="min-w-0 text-negative">
          {problem}
        </Text>
      )}
      <Button variant="primary" onClick={retry} disabled={busy} className="shrink-0">
        Retry
      </Button>
    </div>
  );
}

type Copied = "idle" | "copied" | "failed";

const COPY_TEXT: Readonly<Record<Copied, string>> = {
  idle: "",
  copied: "Markdown copied",
  failed: "Copy failed. The browser blocked the clipboard.",
};

export function ExportReport({ markdown, href }: Readonly<{ markdown: string; href: string }>) {
  const [copied, setCopied] = useState<Copied>("idle");
  const copy = () => {
    setCopied("idle");
    if (typeof navigator.clipboard?.writeText !== "function") {
      setCopied("failed");
      return;
    }
    navigator.clipboard.writeText(markdown).then(
      () => setCopied("copied"),
      () => setCopied("failed"),
    );
  };
  return (
    <div className="flex min-w-0 items-center gap-2 print:hidden">
      <output className="min-w-0 truncate text-xs leading-4 text-muted-foreground">{COPY_TEXT[copied]}</output>
      <Menu>
        <MenuTrigger asChild>
          <Button>
            Export
            <ChevronDown aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          <MenuItem onSelect={copy}>Copy as Markdown</MenuItem>
          <MenuItem asChild>
            <a href={href} download>
              Download Markdown
            </a>
          </MenuItem>
          <MenuItem onSelect={() => globalThis.print()}>Save as PDF</MenuItem>
        </MenuContent>
      </Menu>
    </div>
  );
}

"use client";

import { useRef, useState } from "react";
import { Button } from "./button";

type CopyStatus = "idle" | "copied" | "failed";

const statusText: Record<CopyStatus, string> = {
  idle: "",
  copied: "Copied",
  failed: "Copy failed. Select the reference to copy it.",
};

export function CopyButton({ value, label }: Readonly<{ value: string; label: string }>) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const latest = useRef(0);
  const copy = () => {
    const request = latest.current + 1;
    latest.current = request;
    const settle = (next: CopyStatus) => {
      if (latest.current === request) setStatus(next);
    };
    setStatus("idle");
    if (typeof navigator.clipboard?.writeText !== "function") {
      settle("failed");
      return;
    }
    navigator.clipboard.writeText(value).then(
      () => settle("copied"),
      () => settle("failed"),
    );
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant="ghost" onClick={copy}>
        {label}
      </Button>
      <output className="text-xs leading-4 text-muted-foreground">{statusText[status]}</output>
    </span>
  );
}

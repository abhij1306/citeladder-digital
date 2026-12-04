"use client";

import { useRef, useState } from "react";
import { Button } from "./button";

type CopyStatus = "idle" | "copied" | "failed";

export type CopyButtonProps = {
  value: string | (() => string);
  label: string;
  variant?: "ghost" | "secondary";
  copied?: string;
};

export function CopyButton({ value, label, variant = "ghost", copied = "Copied" }: Readonly<CopyButtonProps>) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const latest = useRef(0);
  const statusText: Record<CopyStatus, string> = {
    idle: "",
    copied,
    failed: "Copy failed. The browser blocked the clipboard.",
  };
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
    navigator.clipboard.writeText(typeof value === "string" ? value : value()).then(
      () => settle("copied"),
      () => settle("failed"),
    );
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant={variant} onClick={copy}>
        {label}
      </Button>
      <output className="text-xs leading-4 text-muted-foreground">{statusText[status]}</output>
    </span>
  );
}

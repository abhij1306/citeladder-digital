"use client";

import { useState } from "react";
import { Button } from "./button";

type CopyStatus = "idle" | "copied" | "failed";

const statusText: Record<CopyStatus, string> = {
  idle: "",
  copied: "Copied",
  failed: "Copy failed. Select the reference to copy it.",
};

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const copy = () => {
    setStatus("idle");
    if (typeof navigator.clipboard?.writeText !== "function") {
      setStatus("failed");
      return;
    }
    navigator.clipboard.writeText(value).then(
      () => setStatus("copied"),
      () => setStatus("failed"),
    );
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant="ghost" onClick={copy}>
        {label}
      </Button>
      <span role="status" className="text-xs leading-4 text-muted-foreground">
        {statusText[status]}
      </span>
    </span>
  );
}

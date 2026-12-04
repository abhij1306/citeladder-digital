"use client";

import { useState } from "react";
import { Button } from "./button";

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(value).then(() => setCopied(true));
  };
  return (
    <Button variant="ghost" onClick={copy} aria-live="polite">
      {copied ? "Copied" : label}
    </Button>
  );
}

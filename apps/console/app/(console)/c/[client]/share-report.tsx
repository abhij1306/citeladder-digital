"use client";

import { CopyButton } from "@citeladder/ui";

const pageAddress = () => globalThis.location.href;

export function ShareReport() {
  return <CopyButton value={pageAddress} label="Share report" variant="secondary" copied="Link copied" />;
}

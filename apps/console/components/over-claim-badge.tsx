import { Absence, Badge } from "@citeladder/ui";
import type { OverClaim } from "@/lib/revenue";

export function OverClaimBadge({ value }: Readonly<{ value: OverClaim }>) {
  return value.kind === "measured" ? <Badge tone={value.tone}>{value.text}</Badge> : <Absence reason="not_measured" />;
}

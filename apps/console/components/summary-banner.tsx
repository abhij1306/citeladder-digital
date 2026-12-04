import { AiSummary } from "@citeladder/ui";
import type { SummaryView } from "@/lib/insights";

export function SummaryBanner({ summary }: Readonly<{ summary: SummaryView }>) {
  const link = summary.action === undefined ? {} : { action: summary.action };
  return (
    <AiSummary meta={summary.meta} {...link}>
      {summary.text}
    </AiSummary>
  );
}

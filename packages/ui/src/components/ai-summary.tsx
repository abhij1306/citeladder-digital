import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { AppLink } from "./app-link";

export type AiSummaryProps = {
  children: ReactNode;
  action?: { label: string; href: string };
  meta?: string;
  className?: string;
};

export function AiSummary({ children, action, meta, className }: Readonly<AiSummaryProps>) {
  return (
    <aside
      aria-label="AI summary"
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg bg-accent-soft px-4 py-3 text-accent-foreground",
        className,
      )}
    >
      <div className="flex items-center gap-2">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-accent" />
        <span className="font-mono text-xs leading-4 font-medium whitespace-nowrap">AI summary</span>
        {meta ? <span className="truncate text-xs leading-4">{meta}</span> : null}
      </div>
      <div className="text-sm leading-5">
        {children}
        {action ? (
          <>
            {" "}
            <AppLink href={action.href} className="font-medium text-accent-foreground underline underline-offset-2">
              {action.label}
            </AppLink>
          </>
        ) : null}
      </div>
    </aside>
  );
}

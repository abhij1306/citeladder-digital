import type { ReactNode } from "react";
import { cn } from "../lib/cn";

export type EmptyStateProps = {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
};

export function EmptyState({ title, children, action, className }: Readonly<EmptyStateProps>) {
  return (
    <div className={cn("mx-auto flex max-w-[480px] flex-col items-center gap-2 px-4 py-12 text-center", className)}>
      <h2 className="m-0 text-base leading-6 font-semibold text-foreground">{title}</h2>
      <div className="text-sm leading-5 text-muted-foreground">{children}</div>
      {action ? <div className="mt-2 flex items-center gap-2">{action}</div> : null}
    </div>
  );
}

export type ErrorStateProps = {
  what: string;
  reference: string;
  retry: ReactNode;
  copy: ReactNode;
  className?: string;
};

export function ErrorState({ what, reference, retry, copy, className }: Readonly<ErrorStateProps>) {
  return (
    <div role="alert" className={cn("flex min-w-0 flex-col items-start gap-3 p-4", className)}>
      <p className="m-0 flex min-w-0 items-baseline gap-2 text-sm leading-5 text-foreground">
        <span aria-hidden className="size-2 shrink-0 translate-y-[-1px] rounded-full bg-negative" />
        <span className="min-w-0">
          {what}{" "}
          <span className="font-mono text-[13px] leading-5 whitespace-nowrap text-muted-foreground">
            Ref {reference}
          </span>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {retry}
        {copy}
      </div>
    </div>
  );
}

import type { ReactNode } from "react";
import { cn } from "../lib/cn";

export function AppShell({ sidebar, children }: Readonly<{ sidebar: ReactNode; children: ReactNode }>) {
  return (
    <div className="grid h-dvh grid-cols-[64px_minmax(0,1fr)] overflow-hidden xl:grid-cols-[232px_minmax(0,1fr)] print:block print:h-auto print:overflow-visible">
      <div className="min-h-0 py-2 pl-2 print:hidden">{sidebar}</div>
      <div className="flex min-h-0 min-w-0 flex-col pt-2">{children}</div>
    </div>
  );
}

export type PageFrameProps = {
  header: ReactNode;
  children: ReactNode;
  width?: "fill" | "reading";
  busy?: boolean;
  label?: string;
};

export function PageFrame({ header, children, width = "fill", busy, label }: Readonly<PageFrameProps>) {
  const column = width === "reading" ? "mx-auto w-full max-w-[1040px]" : "w-full";
  return (
    <>
      <div className="px-4 min-[900px]:px-6">
        <div className={column}>{header}</div>
      </div>
      <main
        aria-busy={busy}
        aria-label={label}
        className="relative min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-16 [scrollbar-gutter:stable] min-[900px]:px-6 print:overflow-visible"
      >
        <div className={cn("flex min-w-0 flex-col gap-4", column)}>{children}</div>
      </main>
    </>
  );
}

import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Delta, type Change } from "./badge";
import { InfoHint } from "./info-hint";

export type StatProps = {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  change?: Change;
  className?: string;
};

export function Stat({ label, value, hint, change, className }: Readonly<StatProps>) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1 rounded-lg border bg-card p-4 shadow-card", className)}>
      <dt className="flex min-w-0 items-center gap-1 text-sm leading-5 text-muted-foreground">
        <span className="truncate">{label}</span>
        {hint ? <InfoHint label={`About ${label}`}>{hint}</InfoHint> : null}
      </dt>
      <dd className="m-0 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-2xl leading-8 font-semibold text-foreground tabular-nums">{value}</span>
        {change ? <Delta change={change} className="self-center" /> : null}
      </dd>
    </div>
  );
}

const kpiGrid =
  "m-0 grid grid-cols-1 gap-4 sm:grid-cols-2 sm:[&:has(>:last-child:nth-child(odd))]:grid-cols-1 lg:grid-flow-col lg:auto-cols-fr lg:grid-cols-none lg:[&:has(>:last-child:nth-child(odd))]:grid-cols-none";

export function KpiRow({ children, className }: Readonly<{ children: ReactNode; className?: string }>) {
  return <dl className={cn(kpiGrid, className)}>{children}</dl>;
}

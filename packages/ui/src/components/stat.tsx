import { Children, type CSSProperties, type ReactNode } from "react";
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

export function Stat({ label, value, hint, change, className }: StatProps) {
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

export function kpiColumns(count: number): string {
  const wide = "lg:grid-cols-[repeat(var(--kpi-cols),minmax(0,1fr))]";
  return count % 2 === 0 ? cn("sm:grid-cols-2", wide) : wide;
}

export function KpiRow({ children, className }: { children: ReactNode; className?: string }) {
  const count = Children.toArray(children).length;
  const style = { "--kpi-cols": String(count) } as CSSProperties;
  return (
    <dl className={cn("m-0 grid grid-cols-1 gap-4", kpiColumns(count), className)} style={style}>
      {children}
    </dl>
  );
}

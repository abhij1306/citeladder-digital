import type { ReactNode } from "react";
import { cn } from "../lib/cn";
import { Delta, type Change } from "./badge";
import { Card, CardHeader } from "./card";

export type ChartSeries = "chart-1" | "chart-2" | "chart-3" | "chart-4";

const swatch: Record<ChartSeries, string> = {
  "chart-1": "bg-chart-1",
  "chart-2": "bg-chart-2",
  "chart-3": "bg-chart-3",
  "chart-4": "bg-chart-4",
};

export type LegendItem = { series: ChartSeries; label: string; value?: ReactNode };

export type ChartCardProps = {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
  figure?: { value: ReactNode; change?: Change; basis?: string };
  legend?: LegendItem[];
  height?: number;
  description: string;
  children: ReactNode;
  className?: string;
};

export function ChartCard({
  title,
  meta,
  actions,
  figure,
  legend = [],
  height = 240,
  description,
  children,
  className,
}: Readonly<ChartCardProps>) {
  return (
    <Card className={cn("flex flex-col", className)}>
      <CardHeader title={title} meta={meta} actions={actions} />
      {figure ? (
        <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 px-4 pt-1">
          <span className="text-2xl leading-8 font-semibold text-foreground tabular-nums">{figure.value}</span>
          {figure.change ? <Delta change={figure.change} className="self-center" /> : null}
          {figure.basis ? <span className="text-xs leading-4 text-muted-foreground">{figure.basis}</span> : null}
        </div>
      ) : null}
      <figure className="m-0 min-w-0 px-4 pt-4" style={{ height: height + 16 }}>
        <figcaption className="sr-only">{description}</figcaption>
        {children}
      </figure>
      {legend.length > 0 ? (
        <ul className="m-0 mt-auto grid list-none grid-cols-[repeat(auto-fit,minmax(120px,1fr))] gap-2 p-4 pt-4">
          {legend.map((item) => (
            <li
              key={`${item.series}-${item.label}`}
              className="flex min-w-0 flex-col gap-0.5 rounded-md bg-muted px-3 py-2"
            >
              <span className="flex min-w-0 items-center gap-2 text-xs leading-4 text-muted-foreground">
                <span aria-hidden className={cn("size-2 shrink-0 rounded-xs", swatch[item.series])} />
                <span className="truncate">{item.label}</span>
              </span>
              {item.value === undefined ? null : (
                <span className="text-sm leading-5 font-medium text-foreground tabular-nums">{item.value}</span>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <div className="h-4" />
      )}
    </Card>
  );
}

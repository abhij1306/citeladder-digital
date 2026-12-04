"use client";

import { formatCompact } from "@citeladder/core";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ChartFrame,
  Tooltip,
  XAxis,
  YAxis,
  axisProps,
  chartColor,
  gridProps,
  tooltipProps,
} from "@citeladder/ui/chart";

export type ChannelClaim = { readonly channel: string; readonly claimed: number | null; readonly matched: number };

const LAKH = 100_000;
const STEPS = [1, 2, 2.5, 5, 10];
const TICK_COUNT = 3;

function tick(value: number): string {
  if (value === 0) return "₹0";
  if (value < LAKH) return `₹${formatCompact(value)}`;
  return `₹${(value / LAKH).toLocaleString("en-IN", { maximumFractionDigits: 2 })}L`;
}

export function claimTicks(rows: readonly ChannelClaim[]): number[] {
  const top = Math.max(0, ...rows.flatMap((row) => [row.claimed ?? 0, row.matched]));
  if (top === 0) return [0];
  const raw = top / TICK_COUNT;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = (STEPS.find((candidate) => candidate * magnitude >= raw) ?? 10) * magnitude;
  return Array.from({ length: Math.ceil(top / step) + 1 }, (_, index) => index * step);
}

const shortChannel = (channel: string) => channel.split(/[ ,]/)[0] ?? channel;

const tooltipValue = (value: unknown) => (typeof value === "number" ? tick(value) : "not reported");

export function ClaimedChart({ rows }: Readonly<{ rows: readonly ChannelClaim[] }>) {
  const ticks = claimTicks(rows);
  return (
    <ChartFrame>
      <BarChart data={[...rows]} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} {...gridProps} />
        <XAxis dataKey="channel" {...axisProps} tickMargin={8} interval={0} tickFormatter={shortChannel} />
        <YAxis
          {...axisProps}
          width={48}
          ticks={ticks}
          domain={[0, ticks.at(-1) ?? 0]}
          tickFormatter={tick}
          tickMargin={4}
        />
        <Tooltip {...tooltipProps} formatter={tooltipValue} />
        <Bar dataKey="claimed" name="Platform claim" fill={chartColor.third} radius={[2, 2, 0, 0]} maxBarSize={28} />
        <Bar
          dataKey="matched"
          name="Matched to Shopify"
          fill={chartColor.client}
          radius={[2, 2, 0, 0]}
          maxBarSize={28}
        />
      </BarChart>
    </ChartFrame>
  );
}

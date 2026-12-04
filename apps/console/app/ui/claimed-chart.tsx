"use client";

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

export type ChannelClaim = { channel: string; claimed: number | null; matched: number };

const lakh = (value: number) =>
  value === 0 ? "₹0" : `₹${(value / 100000).toLocaleString("en-IN", { maximumFractionDigits: 2 })}L`;

const ticks = [0, 100000, 200000, 300000];

const tooltipValue = (value: unknown) => (typeof value === "number" ? lakh(value) : "not reported");

export function ClaimedChart({ rows }: Readonly<{ rows: ChannelClaim[] }>) {
  return (
    <ChartFrame>
      <BarChart data={rows} barGap={2} barCategoryGap="28%" margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} {...gridProps} />
        <XAxis dataKey="channel" {...axisProps} tickMargin={8} interval={0} />
        <YAxis {...axisProps} width={48} ticks={ticks} domain={[0, 300000]} tickFormatter={lakh} tickMargin={4} />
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

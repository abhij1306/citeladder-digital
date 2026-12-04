"use client";

import type { ReactElement } from "react";
import { ResponsiveContainer } from "recharts";

export { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";

export const chartColor = {
  client: "var(--chart-1)",
  ink: "var(--chart-2)",
  third: "var(--chart-3)",
  other: "var(--chart-4)",
  grid: "var(--chart-grid)",
} as const;

export const axisProps = {
  tick: { fill: "var(--muted-foreground)", fontSize: 12 },
  tickLine: false,
  axisLine: false,
} as const;

export const gridProps = {
  stroke: chartColor.grid,
  strokeDasharray: "2 4",
} as const;

export const tooltipProps = {
  cursor: { fill: "var(--muted)", fillOpacity: 0.6 },
  contentStyle: {
    background: "var(--popover)",
    border: "none",
    borderRadius: 4,
    boxShadow: "var(--shadow-pop)",
    color: "var(--foreground)",
    fontSize: 12,
    lineHeight: "16px",
    padding: "8px 12px",
  },
  itemStyle: { color: "var(--foreground)", padding: 0 },
  labelStyle: { color: "var(--muted-foreground)", marginBottom: 4 },
} as const;

export function ChartFrame({ children }: Readonly<{ children: ReactElement }>) {
  return (
    <div className="h-full w-full min-w-0">
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 640, height: 240 }}>
        {children}
      </ResponsiveContainer>
    </div>
  );
}

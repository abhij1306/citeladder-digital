import type { CSSProperties } from "react";
import { cn } from "../lib/cn";

export function Skeleton({ className, style }: Readonly<{ className?: string; style?: CSSProperties }>) {
  return (
    <span aria-hidden className={cn("skeleton-band block min-h-3 rounded-sm bg-muted", className)} style={style} />
  );
}

export function SkeletonRows({ rows, columns }: Readonly<{ rows: number; columns: number }>) {
  return (
    <div aria-hidden className="flex flex-col">
      <div className="flex h-9 items-center gap-6 bg-muted px-4" />
      {Array.from({ length: rows }, (_, row) => (
        <div key={row} className="flex h-10 items-center gap-6 border-t px-4">
          {Array.from({ length: columns }, (_, column) => (
            <Skeleton key={column} className={cn("h-3", column === 0 ? "flex-[3]" : "flex-1")} />
          ))}
        </div>
      ))}
    </div>
  );
}

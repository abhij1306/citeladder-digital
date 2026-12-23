import type { ComponentPropsWithoutRef } from "react";
import { cn } from "../lib/cn";
import { AppLink, type AppLinkProps } from "./app-link";

type TableProps = ComponentPropsWithoutRef<"table"> & { minWidth?: number; label?: string };

export function Table({ className, minWidth, label, style, ...props }: Readonly<TableProps>) {
  const scrolls = minWidth !== undefined;
  const table = (
    <table
      className={cn("w-full border-collapse text-left text-sm leading-5", className)}
      style={minWidth === undefined ? style : { minWidth, ...style }}
      {...props}
    />
  );
  if (!scrolls) return <div className="min-w-0 overflow-x-auto">{table}</div>;
  return (
    <div className="min-w-0 has-[>:focus-visible]:outline-2 has-[>:focus-visible]:-outline-offset-2 has-[>:focus-visible]:outline-ring">
      <div
        className="edge-fade-x min-w-0 overflow-x-auto focus-visible:outline-none"
        tabIndex={0}
        {...(label === undefined ? {} : { role: "region", "aria-label": label })}
      >
        {table}
      </div>
    </div>
  );
}

export function TableHeader(props: Readonly<ComponentPropsWithoutRef<"thead">>) {
  return <thead {...props} />;
}

export function TableBody(props: Readonly<ComponentPropsWithoutRef<"tbody">>) {
  return <tbody {...props} />;
}

export function TableRow({ className, ...props }: Readonly<ComponentPropsWithoutRef<"tr">>) {
  return (
    <tr
      className={cn("relative border-t border-border transition-colors duration-150 hover:bg-muted/60", className)}
      {...props}
    />
  );
}

type Align = { numeric?: boolean | undefined; identity?: boolean | undefined };

function cellAlign({ numeric, identity }: Align): string {
  return cn(numeric && "text-right tabular-nums whitespace-nowrap", identity && "w-full max-w-0");
}

export function TableHead({
  className,
  numeric,
  identity,
  ...props
}: Readonly<ComponentPropsWithoutRef<"th"> & Align>) {
  return (
    <th
      scope="col"
      className={cn(
        "h-9 bg-muted px-3 text-xs leading-4 font-medium whitespace-nowrap text-muted-foreground first:pl-4 last:pr-4",
        cellAlign({ numeric, identity }),
        className,
      )}
      {...props}
    />
  );
}

export function TableCell({
  className,
  numeric,
  identity,
  ...props
}: Readonly<ComponentPropsWithoutRef<"td"> & Align>) {
  return (
    <td
      className={cn("h-10 px-3 align-middle first:pl-4 last:pr-4", cellAlign({ numeric, identity }), className)}
      {...props}
    />
  );
}

export function TableRowLink({ className, ...props }: Readonly<AppLinkProps>) {
  return (
    <AppLink
      className={cn(
        "block truncate text-foreground no-underline after:absolute after:inset-0 hover:underline focus-visible:underline",
        className,
      )}
      {...props}
    />
  );
}

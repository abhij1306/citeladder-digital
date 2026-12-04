import type { ComponentPropsWithoutRef, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "../lib/cn";

const hideWhenCollapsed = "@max-[160px]/sidebar:sr-only";
const centerWhenCollapsed = "@max-[160px]/sidebar:justify-center @max-[160px]/sidebar:px-0";

export function Sidebar({ className, children }: Readonly<{ className?: string; children: ReactNode }>) {
  return (
    <div
      className={cn(
        "@container/sidebar flex h-full min-h-0 flex-col gap-4 overflow-y-auto rounded-lg border bg-card p-2 shadow-float",
        className,
      )}
    >
      {children}
    </div>
  );
}

export type SidebarClientProps = ComponentPropsWithoutRef<"button"> & { name: string; meta: string };

export function SidebarClient({ name, meta, className, ...props }: Readonly<SidebarClientProps>) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-10 w-full min-w-0 shrink-0 items-center gap-2 rounded-md px-2 text-left hover:bg-muted",
        centerWhenCollapsed,
        className,
      )}
      {...props}
    >
      <span
        aria-hidden
        className="inline-flex size-6 shrink-0 items-center justify-center rounded-xs bg-accent text-xs leading-4 font-semibold text-on-accent"
      >
        {Array.from(name)[0]}
      </span>
      <span className={cn("flex min-w-0 flex-1 flex-col", hideWhenCollapsed)}>
        <span className="truncate text-sm leading-5 font-medium text-foreground">{name}</span>
        <span className="truncate text-xs leading-4 text-muted-foreground">{meta}</span>
      </span>
      <ChevronsUpDown
        aria-hidden
        className={cn("size-4 shrink-0 stroke-[1.75] text-muted-foreground", hideWhenCollapsed)}
      />
    </button>
  );
}

export function SidebarNav({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <nav aria-label={label} className="flex flex-col gap-4">
      {children}
    </nav>
  );
}

export function SidebarGroup({ label, children }: Readonly<{ label?: string; children: ReactNode }>) {
  return (
    <div className="flex flex-col gap-1">
      {label ? (
        <span className={cn("px-2 text-xs leading-4 font-medium text-muted-foreground", hideWhenCollapsed)}>
          {label}
        </span>
      ) : null}
      <ul className="m-0 flex list-none flex-col gap-0.5 p-0">{children}</ul>
    </div>
  );
}

export type SidebarItemProps = ComponentPropsWithoutRef<"a"> & {
  icon: LucideIcon;
  label: string;
  current?: boolean;
  count?: number;
  trailing?: ReactNode;
};

export function SidebarItem({
  icon: Icon,
  label,
  current = false,
  count,
  trailing,
  className,
  ...props
}: Readonly<SidebarItemProps>) {
  return (
    <li>
      <a
        aria-current={current ? "page" : undefined}
        className={cn(
          "flex h-8 min-w-0 items-center gap-2 rounded-md px-2 text-sm leading-5 font-medium text-muted-foreground no-underline transition-colors duration-150 hover:bg-muted hover:text-foreground",
          current && "bg-muted text-foreground",
          centerWhenCollapsed,
          className,
        )}
        {...props}
      >
        <Icon aria-hidden className={cn("size-4 shrink-0 stroke-[1.75]", current && "text-accent")} />
        <span className={cn("min-w-0 flex-1 truncate", hideWhenCollapsed)}>{label}</span>
        {count === undefined ? null : <span className="sr-only">, </span>}
        {count === undefined ? null : (
          <span
            className={cn(
              "inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs leading-4 font-medium text-foreground tabular-nums",
              current ? "bg-card" : "bg-muted",
              hideWhenCollapsed,
            )}
          >
            {count.toLocaleString("en-IN")}
          </span>
        )}
        {trailing ? <span className={cn("shrink-0 text-xs leading-4", hideWhenCollapsed)}>{trailing}</span> : null}
      </a>
    </li>
  );
}

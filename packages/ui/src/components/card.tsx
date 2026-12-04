import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { cn } from "../lib/cn";
import { Text } from "./text";

export function Card({ className, ...props }: Readonly<ComponentPropsWithoutRef<"section">>) {
  return (
    <section
      className={cn("min-w-0 overflow-hidden rounded-lg border bg-card text-foreground shadow-card", className)}
      {...props}
    />
  );
}

export type CardHeaderProps = {
  title: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  titleId?: string;
  className?: string;
};

export function CardHeader({ title, meta, actions, titleId, className }: Readonly<CardHeaderProps>) {
  return (
    <header className={cn("flex min-h-8 min-w-0 items-center gap-3 px-4 pt-4", className)}>
      <div className="flex min-w-0 flex-1 items-baseline gap-2">
        <Text as="h2" id={titleId} variant="heading" className="max-w-full min-w-0 shrink-0 truncate">
          {title}
        </Text>
        {meta === undefined ? null : (
          <Text variant="caption" tone="secondary" className="min-w-0 shrink-[100] truncate">
            {meta}
          </Text>
        )}
      </div>
      {actions === undefined ? null : <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}

export function CardBody({ className, ...props }: Readonly<ComponentPropsWithoutRef<"div">>) {
  return <div className={cn("p-4", className)} {...props} />;
}

export function CardFlush({ className, ...props }: Readonly<ComponentPropsWithoutRef<"div">>) {
  return <div className={cn("mt-4 min-w-0", className)} {...props} />;
}

"use client";

import type { ComponentPropsWithoutRef } from "react";
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "../lib/cn";

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ className, ...props }: ComponentPropsWithoutRef<typeof TabsPrimitive.List>) {
  return <TabsPrimitive.List className={cn("flex min-w-0 items-end gap-4 border-b", className)} {...props} />;
}

type TabsTriggerProps = Omit<ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>, "children"> & {
  label: string;
  count?: number;
};

export function TabsTrigger({ className, label, count, ...props }: TabsTriggerProps) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "-mb-px inline-flex h-8 shrink-0 items-center border-b-2 border-transparent text-sm leading-5 font-medium whitespace-nowrap text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:rounded-xs data-[state=active]:border-accent data-[state=active]:text-foreground",
        className,
      )}
      {...props}
    >
      {count === undefined ? label : `${label} (${count.toLocaleString("en-IN")})`}
    </TabsPrimitive.Trigger>
  );
}

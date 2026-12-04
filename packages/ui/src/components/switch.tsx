"use client";

import type { ComponentPropsWithoutRef } from "react";
import { Switch as SwitchPrimitive } from "radix-ui";
import { cn } from "../lib/cn";

export type SwitchProps = ComponentPropsWithoutRef<typeof SwitchPrimitive.Root>;

export function Switch({ className, ...props }: Readonly<SwitchProps>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "group inline-flex h-6 w-10 shrink-0 items-center rounded-full border border-input bg-muted p-0.5 transition-colors duration-150 ease-out motion-reduce:transition-none disabled:opacity-60 data-[state=checked]:border-foreground data-[state=checked]:bg-foreground",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 rounded-full bg-card shadow-control transition-transform duration-150 ease-out motion-reduce:transition-none data-[state=checked]:translate-x-4.5" />
    </SwitchPrimitive.Root>
  );
}

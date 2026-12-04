"use client";

import type { ReactNode } from "react";
import { Info } from "lucide-react";
import { Tooltip } from "radix-ui";

export function InfoHint({ label, children }: Readonly<{ label: string; children: ReactNode }>) {
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger
          aria-label={label}
          className="inline-flex size-4 shrink-0 items-center justify-center rounded-xs text-muted-foreground hover:text-foreground"
        >
          <Info aria-hidden className="size-3.5 stroke-2" />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="top"
            align="start"
            sideOffset={4}
            className="pop-motion z-50 max-w-[280px] rounded-sm bg-popover px-2 py-1 text-xs leading-4 text-foreground shadow-pop"
          >
            {children}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

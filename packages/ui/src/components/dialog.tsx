"use client";

import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { cn } from "../lib/cn";
import { Text } from "./text";

export const Dialog = DialogPrimitive.Root;
export const DialogTrigger = DialogPrimitive.Trigger;
export const DialogClose = DialogPrimitive.Close;

export type DialogContentProps = Omit<ComponentPropsWithoutRef<typeof DialogPrimitive.Content>, "title"> & {
  title: string;
  description?: ReactNode;
  side?: "center" | "end";
};

const placement = {
  center:
    "top-1/2 left-1/2 max-h-[calc(100dvh-32px)] w-[min(480px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 rounded-lg",
  end: "top-0 right-0 h-dvh w-[min(480px,100vw)]",
} as const;

export function DialogContent({
  title,
  description,
  side = "center",
  children,
  className,
  ...props
}: Readonly<DialogContentProps>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="pop-motion fixed inset-0 z-50 bg-scrim" />
      <DialogPrimitive.Content
        {...(description === undefined ? { "aria-describedby": undefined } : {})}
        className={cn(
          "pop-motion fixed z-50 flex flex-col gap-4 overflow-y-auto bg-popover p-4 text-foreground shadow-pop",
          placement[side],
          className,
        )}
        {...props}
      >
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <DialogPrimitive.Title asChild>
              <Text as="h2" variant="heading">
                {title}
              </Text>
            </DialogPrimitive.Title>
            {description === undefined ? null : (
              <DialogPrimitive.Description asChild>
                <Text as="p" tone="secondary" className="m-0">
                  {description}
                </Text>
              </DialogPrimitive.Description>
            )}
          </div>
          <DialogPrimitive.Close
            aria-label="Close"
            className="inline-flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X aria-hidden className="size-4 stroke-[1.75]" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

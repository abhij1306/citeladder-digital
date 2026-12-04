"use client";

import type { ComponentPropsWithoutRef } from "react";
import { Check } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { cn } from "../lib/cn";

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;
export const MenuGroup = DropdownMenu.Group;
export const MenuRadioGroup = DropdownMenu.RadioGroup;

const itemClass =
  "relative flex h-8 min-w-0 cursor-default items-center gap-2 rounded-sm pr-2 pl-8 text-sm leading-5 text-foreground no-underline outline-none select-none data-[disabled]:text-muted-foreground data-[disabled]:opacity-60 data-[highlighted]:bg-muted [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.75]";

export function MenuContent({
  className,
  sideOffset = 4,
  ...props
}: Readonly<ComponentPropsWithoutRef<typeof DropdownMenu.Content>>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        sideOffset={sideOffset}
        className={cn(
          "pop-motion z-50 max-h-[var(--radix-dropdown-menu-content-available-height)] min-w-[max(var(--radix-dropdown-menu-trigger-width),200px)] overflow-y-auto rounded-md bg-popover p-1 shadow-pop",
          className,
        )}
        {...props}
      />
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ className, ...props }: Readonly<ComponentPropsWithoutRef<typeof DropdownMenu.Item>>) {
  return <DropdownMenu.Item className={cn(itemClass, className)} {...props} />;
}

export function MenuRadioItem({
  className,
  children,
  ...props
}: Readonly<ComponentPropsWithoutRef<typeof DropdownMenu.RadioItem>>) {
  return (
    <DropdownMenu.RadioItem className={cn(itemClass, className)} {...props}>
      <span className="absolute left-2 inline-flex size-4 items-center justify-center">
        <DropdownMenu.ItemIndicator>
          <Check aria-hidden />
        </DropdownMenu.ItemIndicator>
      </span>
      {children}
    </DropdownMenu.RadioItem>
  );
}

export function MenuLabel({ className, ...props }: Readonly<ComponentPropsWithoutRef<typeof DropdownMenu.Label>>) {
  return (
    <DropdownMenu.Label
      className={cn("min-w-0 truncate px-2 pt-2 pb-1 text-xs leading-4 font-medium text-muted-foreground", className)}
      {...props}
    />
  );
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="-mx-1 my-1 h-px bg-border" />;
}

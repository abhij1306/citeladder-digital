import type { ComponentPropsWithoutRef, ElementType } from "react";
import { cn } from "../lib/cn";

export const textRoles = {
  "page-title": "font-display text-[20px] leading-7 font-normal",
  heading: "text-base leading-6 font-semibold",
  subheading: "text-sm leading-5 font-semibold",
  body: "text-sm leading-5 font-normal",
  label: "text-sm leading-5 font-medium",
  prose: "text-base leading-[26px] font-normal",
  caption: "text-xs leading-4 font-normal",
  "caption-strong": "text-xs leading-4 font-medium",
  figure: "text-2xl leading-8 font-semibold tabular-nums",
  "figure-hero": "text-[32px] leading-10 font-semibold tabular-nums",
  code: "font-mono text-[13px] leading-5 font-normal",
} as const;

export type TextRole = keyof typeof textRoles;
export type TextTone = "primary" | "secondary";

const tones: Record<TextTone, string> = {
  primary: "text-foreground",
  secondary: "text-muted-foreground",
};

type TextProps<E extends ElementType> = {
  as?: E;
  variant?: TextRole;
  tone?: TextTone;
} & Omit<ComponentPropsWithoutRef<E>, "as">;

export function textClass(role: TextRole, tone: TextTone = "primary"): string {
  return cn(textRoles[role], tones[tone]);
}

export function Text<E extends ElementType = "span">({
  as,
  variant = "body",
  tone = "primary",
  className,
  ...rest
}: TextProps<E>) {
  const Component: ElementType = as ?? "span";
  return <Component className={cn(textClass(variant, tone), className)} {...rest} />;
}

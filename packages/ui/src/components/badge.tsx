import type { ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  CircleAlert,
  CircleCheck,
  CircleDot,
  Info,
  Minus,
  Sparkle,
  TriangleAlert,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "../lib/cn";

export type BadgeTone = "positive" | "negative" | "warning" | "info" | "neutral" | "ai";

const toneStyle: Record<BadgeTone, { className: string; Icon: LucideIcon }> = {
  positive: { className: "bg-positive-soft text-positive", Icon: CircleCheck },
  negative: { className: "bg-negative-soft text-negative", Icon: CircleAlert },
  warning: { className: "bg-warning-soft text-warning", Icon: TriangleAlert },
  info: { className: "bg-info-soft text-info", Icon: Info },
  neutral: { className: "bg-muted text-muted-foreground", Icon: CircleDot },
  ai: { className: "bg-accent-soft text-accent-foreground", Icon: Sparkle },
};

const chip =
  "inline-flex h-5 max-w-full shrink-0 items-center gap-1 rounded-xs px-2 text-xs leading-4 font-medium whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0 [&_svg]:stroke-2";

export function Badge({
  tone,
  children,
  className,
}: Readonly<{ tone: BadgeTone; children: ReactNode; className?: string }>) {
  const { className: toneClass, Icon } = toneStyle[tone];
  return (
    <span className={cn(chip, toneClass, className)}>
      <Icon aria-hidden />
      <span className="truncate">{children}</span>
    </span>
  );
}

export type Change = { trend: "up" | "down"; good: boolean; text: string } | { trend: "flat"; text: string };

function changeLook(change: Change): { className: string; Icon: LucideIcon; word: string } {
  switch (change.trend) {
    case "up":
      return { className: changeTone(change.good), Icon: ArrowUp, word: "Up" };
    case "down":
      return { className: changeTone(change.good), Icon: ArrowDown, word: "Down" };
    case "flat":
      return { className: "bg-muted text-muted-foreground", Icon: Minus, word: "No change" };
    default: {
      const never: never = change;
      return never;
    }
  }
}

function changeTone(good: boolean): string {
  return good ? "bg-positive-soft text-positive" : "bg-negative-soft text-negative";
}

export function Delta({ change, className }: Readonly<{ change: Change; className?: string }>) {
  const { className: toneClass, Icon, word } = changeLook(change);
  return (
    <span className={cn(chip, "tabular-nums", toneClass, className)}>
      <Icon aria-hidden />
      <span className="sr-only">{word}</span>
      {change.text}
    </span>
  );
}

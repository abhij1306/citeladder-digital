"use client";

import { cn, textClass } from "@citeladder/ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

const SECTIONS = [
  { key: "funnel", label: "Funnel", path: "" },
  { key: "audits", label: "Page checks", path: "/audits" },
  { key: "tests", label: "Tests", path: "/tests" },
] as const;

export type ConversionSection = (typeof SECTIONS)[number]["key"];

export function SectionNav({ clientId, current }: Readonly<{ clientId: string; current: ConversionSection }>) {
  const period = useSearchParams().get("period");
  const query = period === null ? "" : `?${new URLSearchParams({ period })}`;
  return (
    <nav aria-label="Landing page sections" className="flex gap-4 shadow-[inset_0_-1px_0_var(--border)]">
      {SECTIONS.map((section) => (
        <Link
          key={section.key}
          href={`/c/${clientId}/conversion${section.path}${query}`}
          aria-current={section.key === current ? "page" : undefined}
          className={cn(
            textClass("label", "secondary"),
            "inline-flex h-8 items-center border-b-2 border-transparent no-underline hover:text-foreground focus-visible:rounded-xs",
            section.key === current && "border-accent text-foreground",
          )}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}

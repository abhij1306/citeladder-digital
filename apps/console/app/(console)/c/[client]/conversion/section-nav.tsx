import { cn } from "@citeladder/ui";
import Link from "next/link";

const SECTIONS = [
  { key: "funnel", label: "Funnel", path: "" },
  { key: "tests", label: "Tests", path: "/tests" },
] as const;

export type ConversionSection = (typeof SECTIONS)[number]["key"];

export function SectionNav({ clientId, current }: Readonly<{ clientId: string; current: ConversionSection }>) {
  return (
    <nav aria-label="Landing page sections" className="flex gap-4 shadow-[inset_0_-1px_0_var(--border)]">
      {SECTIONS.map((section) => (
        <Link
          key={section.key}
          href={`/c/${clientId}/conversion${section.path}`}
          aria-current={section.key === current ? "page" : undefined}
          className={cn(
            "inline-flex h-8 items-center border-b-2 border-transparent text-sm leading-5 font-medium text-muted-foreground no-underline hover:text-foreground focus-visible:rounded-xs",
            section.key === current && "border-accent text-foreground",
          )}
        >
          {section.label}
        </Link>
      ))}
    </nav>
  );
}

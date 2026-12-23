import { Skeleton } from "@citeladder/ui";

const SECTIONS = ["first", "second", "third"];

export function SectionNavSkeleton() {
  return (
    <div className="flex h-8 items-center gap-4 shadow-[inset_0_-1px_0_var(--border)]">
      {SECTIONS.map((section) => (
        <Skeleton key={section} className="h-3 w-12" />
      ))}
    </div>
  );
}

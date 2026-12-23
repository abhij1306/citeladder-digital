import { Button, Menu, MenuContent, MenuItem, MenuLabel, MenuTrigger } from "@citeladder/ui";
import { Check, ChevronDown } from "lucide-react";
import Link from "next/link";
import { periodOptions, type InsightWindow, type PeriodOption } from "@/lib/insights";

type PeriodFilterProps = Readonly<{
  path: string;
  window: InsightWindow;
  today: string;
  query?: Readonly<Record<string, string | undefined>>;
}>;

function hrefFor(path: string, query: Readonly<Record<string, string | undefined>>): string {
  const set = Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return `${path}?${new URLSearchParams(set)}`;
}

export function PeriodFilter({ path, window, today, query = {} }: PeriodFilterProps) {
  const options = periodOptions(today);
  const items = (group: readonly PeriodOption[]) =>
    group.map((option) => {
      const current = option.param === window.param;
      return (
        <MenuItem key={option.param} asChild>
          <Link href={hrefFor(path, { ...query, period: option.param })} aria-current={current ? "page" : undefined}>
            <span className="absolute left-2 inline-flex size-4 items-center justify-center">
              {current ? <Check aria-hidden /> : null}
            </span>
            {option.label}
          </Link>
        </MenuItem>
      );
    });
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button>
          <span className="sr-only">Dates: </span>
          {window.name}
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        {items(options.presets)}
        <MenuLabel>Full months</MenuLabel>
        {items(options.months)}
      </MenuContent>
    </Menu>
  );
}

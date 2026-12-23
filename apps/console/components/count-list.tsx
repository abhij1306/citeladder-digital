import { CardFlush } from "@citeladder/ui";

type CountRow = { readonly key: string; readonly label: string; readonly count: string };

export function CountList({ rows }: Readonly<{ rows: readonly CountRow[] }>) {
  return (
    <CardFlush>
      <ul className="m-0 list-none p-0">
        {rows.map((row) => (
          <li key={row.key} className="flex h-10 min-w-0 items-center gap-3 border-t px-4">
            <span className="min-w-0 flex-1 truncate" title={row.label}>
              {row.label}
            </span>
            <span className="font-medium tabular-nums">{row.count}</span>
          </li>
        ))}
      </ul>
    </CardFlush>
  );
}

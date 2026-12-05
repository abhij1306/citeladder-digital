import { ABSENCE_WORDS, type AbsenceReason, type Display } from "@citeladder/core";

type AbsenceProps = { reason: AbsenceReason; spelled?: boolean };

export function Absence({ reason, spelled = false }: Readonly<AbsenceProps>) {
  const word = ABSENCE_WORDS[reason];
  if (spelled) return <span className="text-sm leading-5 font-normal text-muted-foreground">{word}</span>;
  return (
    <span title={word} className="text-muted-foreground">
      <span aria-hidden>—</span>
      <span className="sr-only">{word}</span>
    </span>
  );
}

export function Value({ value, spelled = false }: Readonly<{ value: Display; spelled?: boolean }>) {
  return value.kind === "shown" ? value.text : <Absence reason={value.reason} spelled={spelled} />;
}

import { ABSENCE_WORDS, type AbsenceReason, type Display } from "@citeladder/core";

export function Absence({ reason }: Readonly<{ reason: AbsenceReason }>) {
  const word = ABSENCE_WORDS[reason];
  return (
    <span title={word} className="text-muted-foreground">
      <span aria-hidden>—</span>
      <span className="sr-only">{word}</span>
    </span>
  );
}

export function Value({ value }: Readonly<{ value: Display }>) {
  return value.kind === "shown" ? value.text : <Absence reason={value.reason} />;
}

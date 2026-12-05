export const ABSENCE_REASONS = ["not_measured", "not_connected", "not_set", "not_applicable", "unavailable"] as const;
export type AbsenceReason = (typeof ABSENCE_REASONS)[number];

export const ABSENCE_WORDS: Readonly<Record<AbsenceReason, string>> = {
  not_measured: "not measured",
  not_connected: "not connected",
  not_set: "not set",
  not_applicable: "not applicable",
  unavailable: "unavailable",
};

export type Absent = { readonly kind: "absent"; readonly reason: AbsenceReason };
export type Shown = { readonly kind: "shown"; readonly text: string };
export type Display = Absent | Shown;

const SPACED_PERCENT = /(\d)\s+%/gu;

export function tidyPercents(text: string): string {
  return text.replaceAll(SPACED_PERCENT, "$1%");
}

export function display<T>(value: T | null, how: { format: (value: T) => string; whenNull: AbsenceReason }): Display {
  return value === null ? { kind: "absent", reason: how.whenNull } : { kind: "shown", text: how.format(value) };
}

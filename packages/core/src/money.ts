import { z } from "zod";

export const paiseSchema = z.number().int().safe();
export type Paise = number;

const PAISE_PER_RUPEE = 100;
const groupedRupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const compactNumber = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1, useGrouping: false });

type CompactUnit = { readonly suffix: string; readonly size: number; readonly decimals: number };

const THOUSAND: CompactUnit = { suffix: "K", size: 1_000, decimals: 0 };
const LARGE_UNITS: readonly CompactUnit[] = [
  { suffix: "Cr", size: 10_000_000, decimals: 1 },
  { suffix: "L", size: 100_000, decimals: 1 },
];

export function rupeesToPaise(rupees: number): Paise {
  return paiseSchema.parse(Math.round(rupees * PAISE_PER_RUPEE));
}

export function paiseToRupees(paise: Paise): number {
  return paise / PAISE_PER_RUPEE;
}

function signed(paise: Paise, body: string): string {
  return paise < 0 ? `-₹${body}` : `₹${body}`;
}

export function formatInr(paise: Paise): string {
  const rupees = Math.round(Math.abs(paise) / PAISE_PER_RUPEE);
  return signed(rupees === 0 ? 0 : paise, groupedRupees.format(rupees));
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function scaledTo(rupees: number, unit: CompactUnit): number {
  const scaled = rupees / unit.size;
  return roundTo(scaled, scaled < 10 ? 1 : unit.decimals);
}

function compactRupees(rupees: number): string {
  if (Math.round(rupees) < THOUSAND.size) return groupedRupees.format(rupees);
  const unit = LARGE_UNITS.find((candidate) => scaledTo(rupees, candidate) >= 1) ?? THOUSAND;
  return `${compactNumber.format(scaledTo(rupees, unit))}${unit.suffix}`;
}

export function formatInrCompact(paise: Paise): string {
  const rupees = Math.abs(paise) / PAISE_PER_RUPEE;
  const body = compactRupees(rupees);
  return signed(body === "0" ? 0 : paise, body);
}

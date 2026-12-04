import { z } from "zod";

export const paiseSchema = z.number().int().safe();

const PAISE_PER_RUPEE = 100;
const MINUS = "\u2212";
const groupedRupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });

type CompactUnit = { readonly suffix: string; readonly size: number };

const THOUSAND: CompactUnit = { suffix: "K", size: 1_000 };
const LAKH: CompactUnit = { suffix: "L", size: 100_000 };
const CRORE: CompactUnit = { suffix: "Cr", size: 10_000_000 };

const fractionDigits = (min: number, max: number) =>
  new Intl.NumberFormat("en-IN", { minimumFractionDigits: min, maximumFractionDigits: max, useGrouping: false });
const belowTwo = fractionDigits(1, 2);
const belowTen = fractionDigits(1, 1);
const tensUp = fractionDigits(0, 1);
const thousandsBelowTen = fractionDigits(0, 1);
const thousands = fractionDigits(0, 0);

export function rupeesToPaise(rupees: number): number {
  return paiseSchema.parse(Math.round(rupees * PAISE_PER_RUPEE));
}

export function paiseToRupees(paise: number): number {
  return paise / PAISE_PER_RUPEE;
}

function signed(paise: number, body: string): string {
  return paise < 0 ? `${MINUS}₹${body}` : `₹${body}`;
}

export function formatInr(paise: number): string {
  const rupees = Math.round(Math.abs(paise) / PAISE_PER_RUPEE);
  return signed(rupees === 0 ? 0 : paise, groupedRupees.format(rupees));
}

function largeUnit(value: number): CompactUnit | undefined {
  if (Math.round(value / (LAKH.size / 10)) >= (CRORE.size / LAKH.size) * 10) return CRORE;
  return Math.round(value / THOUSAND.size) >= 100 ? LAKH : undefined;
}

function scaledText(scaled: number): string {
  if (Number(belowTwo.format(scaled)) < 2) return belowTwo.format(scaled);
  return Number(belowTen.format(scaled)) < 10 ? belowTen.format(scaled) : tensUp.format(scaled);
}

export function formatCompact(value: number): string {
  const size = Math.abs(value);
  const sign = value < 0 && Math.round(size) > 0 ? MINUS : "";
  if (Math.round(size) < THOUSAND.size) return `${sign}${groupedRupees.format(size)}`;
  const unit = largeUnit(size);
  if (unit !== undefined) return `${sign}${scaledText(size / unit.size)}${unit.suffix}`;
  const scaled = size / THOUSAND.size;
  const text = scaled < 9.95 ? thousandsBelowTen.format(scaled) : thousands.format(scaled);
  return `${sign}${text}${THOUSAND.suffix}`;
}

export function formatInrCell(paise: number): string {
  return Math.round(Math.abs(paise) / PAISE_PER_RUPEE) >= LAKH.size ? formatInrCompact(paise) : formatInr(paise);
}

export function formatInrCompact(paise: number): string {
  const body = formatCompact(Math.abs(paise) / PAISE_PER_RUPEE);
  return signed(body === "0" ? 0 : paise, body);
}

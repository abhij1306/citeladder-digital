import { z } from "zod";
import { SUPPORTED_OPERANDS, type SupportedOperand, type TwentyField, type TwentyView } from "./schemas.ts";

export type SegmentFilter = {
  readonly field: string;
  readonly subField: string | null;
  readonly operand: SupportedOperand;
  readonly value: string;
};

export type SegmentRule =
  | { readonly kind: "filters"; readonly filters: readonly SegmentFilter[] }
  | { readonly kind: "unsupported"; readonly reason: string };

const operandSchema = z.enum(SUPPORTED_OPERANDS);
const scalarSchema = z.union([z.string(), z.number(), z.boolean()]);
const listSchema = z.array(z.unknown());
const objectSchema = z.record(z.string(), z.unknown());
const optionsSchema = z.array(z.string());

export function segmentRule(view: TwentyView, fields: ReadonlyMap<string, TwentyField>): SegmentRule {
  if ((view.anyFieldFilterValue ?? "") !== "") return { kind: "unsupported", reason: "search filter" };
  const filters: SegmentFilter[] = [];
  for (const filter of view.viewFilters) {
    if (filter.viewFilterGroupId !== null) return { kind: "unsupported", reason: "filter groups" };
    if ((filter.relationTargetFieldMetadataId ?? null) !== null) {
      return { kind: "unsupported", reason: "relation filter" };
    }
    const field = fields.get(filter.fieldMetadataId);
    if (field === undefined) return { kind: "unsupported", reason: "unknown field" };
    const operand = operandSchema.safeParse(filter.operand);
    if (!operand.success) return { kind: "unsupported", reason: `operand ${filter.operand}` };
    filters.push({ field: field.name, subField: filter.subFieldName, operand: operand.data, value: filter.value });
  }
  if (filters.length === 0) return { kind: "unsupported", reason: "no filters" };
  return { kind: "filters", filters };
}

function leaves(value: unknown): string[] {
  const scalar = scalarSchema.safeParse(value);
  if (scalar.success) return String(scalar.data) === "" ? [] : [String(scalar.data)];
  const list = listSchema.safeParse(value);
  if (list.success) return list.data.flatMap(leaves);
  const object = objectSchema.safeParse(value);
  if (object.success) return Object.values(object.data).flatMap(leaves);
  return [];
}

function fieldLeaves(record: Readonly<Record<string, unknown>>, filter: SegmentFilter): string[] {
  const value = record[filter.field];
  if (filter.subField === null) return leaves(value);
  const object = objectSchema.safeParse(value);
  return object.success ? leaves(object.data[filter.subField]) : [];
}

function options(value: string): string[] {
  try {
    const parsed = optionsSchema.safeParse(JSON.parse(value));
    return parsed.success ? parsed.data : [value];
  } catch {
    return [value];
  }
}

function lower(values: readonly string[]): string[] {
  return values.map((value) => value.toLowerCase());
}

type Comparison = {
  readonly bound: string;
  readonly parse: (value: string) => number;
  readonly holds: (value: number, bound: number) => boolean;
};

function anyCompared(values: readonly string[], comparison: Comparison): boolean {
  const bound = comparison.parse(comparison.bound);
  return !Number.isNaN(bound) && values.map(comparison.parse).some((value) => comparison.holds(value, bound));
}

function instant(value: string): number {
  return Date.parse(value);
}

export function matches(record: Readonly<Record<string, unknown>>, filter: SegmentFilter): boolean {
  const raw = fieldLeaves(record, filter);
  const values = lower(raw);
  const wanted = filter.value.toLowerCase();
  switch (filter.operand) {
    case "IS":
      return lower(options(filter.value)).some((option) => values.includes(option));
    case "IS_NOT":
      return !lower(options(filter.value)).some((option) => values.includes(option));
    case "CONTAINS":
      return values.some((value) => value.includes(wanted));
    case "DOES_NOT_CONTAIN":
      return !values.some((value) => value.includes(wanted));
    case "IS_EMPTY":
      return values.length === 0;
    case "IS_NOT_EMPTY":
      return values.length > 0;
    case "GREATER_THAN_OR_EQUAL":
      return anyCompared(raw, { bound: filter.value, parse: Number, holds: (value, bound) => value >= bound });
    case "LESS_THAN_OR_EQUAL":
      return anyCompared(raw, { bound: filter.value, parse: Number, holds: (value, bound) => value <= bound });
    case "IS_BEFORE":
      return anyCompared(raw, { bound: filter.value, parse: instant, holds: (value, bound) => value < bound });
    case "IS_AFTER":
      return anyCompared(raw, { bound: filter.value, parse: instant, holds: (value, bound) => value > bound });
    default: {
      const unreachable: never = filter.operand;
      return unreachable;
    }
  }
}

export function inSegment(record: Readonly<Record<string, unknown>>, rule: SegmentRule): boolean {
  return rule.kind === "filters" && rule.filters.every((filter) => matches(record, filter));
}

export function sameFilter(a: SegmentFilter, b: SegmentFilter): boolean {
  return a.field === b.field && a.subField === b.subField && a.operand === b.operand && a.value === b.value;
}

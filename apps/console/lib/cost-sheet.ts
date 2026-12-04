import { LIMITS, paiseSchema } from "@citeladder/core";
import { z } from "zod";

export const COST_COLUMNS = { product: "product_id", title: "title", cost: "cost_inr" } as const;

export const costUploadSchema = z.object({ csv: z.string().min(1).max(LIMITS.costSheetBytes) });

export type CostProblem = { readonly row: number | null; readonly message: string };
export type SheetCost = { readonly row: number; readonly productId: string; readonly costPaise: number };

export type CostSheet =
  | { readonly kind: "parsed"; readonly costs: readonly SheetCost[]; readonly blank: number }
  | { readonly kind: "rejected"; readonly problems: readonly CostProblem[] };

export const costResultSchema = z.object({
  result: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("saved"), updated: z.number().int(), blank: z.number().int() }),
    z.object({
      kind: z.literal("rejected"),
      problems: z.array(z.object({ row: z.number().int().nullable(), message: z.string() })),
    }),
  ]),
});
export type CostResult = z.infer<typeof costResultSchema>["result"];

const RUPEES = /^\d+(\.\d{1,2})?$/;
const PAISE_PER_RUPEE = 100;
const QUOTE = '"';

type SheetRecord = { readonly row: number; readonly cells: readonly string[] };

function splitRecords(text: string): SheetRecord[] {
  const records: string[][] = [];
  let record: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === QUOTE && text.charAt(index + 1) === QUOTE) {
        cell += QUOTE;
        index += 1;
      } else if (char === QUOTE) {
        quoted = false;
      } else {
        cell += char;
      }
    } else if (char === QUOTE) {
      quoted = true;
    } else if (char === ",") {
      record.push(cell);
      cell = "";
    } else if (char === "\n") {
      records.push([...record, cell]);
      record = [];
      cell = "";
    } else if (char !== "\r") {
      cell += char;
    }
  }
  records.push([...record, cell]);
  return records
    .map((cells, index) => ({ row: index + 1, cells }))
    .filter((record) => record.cells.some((value) => value.trim() !== ""));
}

function rupeesToPaise(raw: string): number | null {
  const plain = raw.replaceAll(/[₹,\s]/g, "");
  if (!RUPEES.test(plain)) return null;
  const paise = paiseSchema.safeParse(Math.round(Number(plain) * PAISE_PER_RUPEE));
  return paise.success ? paise.data : null;
}

type RowCheck = { readonly row: number; readonly productId: string; readonly cost: string };

function checkRow(check: RowCheck, seen: Map<string, number>): CostProblem | SheetCost {
  const { row, productId, cost } = check;
  if (productId === "") return { row, message: `Row ${row}: product_id is empty.` };
  const first = seen.get(productId);
  if (first !== undefined)
    return { row, message: `Row ${row}: product ${productId} is listed again (first on row ${first}).` };
  seen.set(productId, row);
  const costPaise = rupeesToPaise(cost);
  if (costPaise === null) {
    return { row, message: `Row ${row}: cost_inr "${cost}" is not a rupee amount, such as 1499 or 1499.50.` };
  }
  return { row, productId, costPaise };
}

export function parseCostSheet(text: string): CostSheet {
  const [head, ...rows] = splitRecords(text.replace(/^\uFEFF/, ""));
  const columns = (head?.cells ?? []).map((name) => name.trim().toLowerCase());
  const productAt = columns.indexOf(COST_COLUMNS.product);
  const costAt = columns.indexOf(COST_COLUMNS.cost);
  if (productAt === -1 || costAt === -1) {
    return {
      kind: "rejected",
      problems: [
        {
          row: head?.row ?? 1,
          message: `The first row must name the columns ${COST_COLUMNS.product} and ${COST_COLUMNS.cost}.`,
        },
      ],
    };
  }
  if (rows.length > LIMITS.costSheetRows) {
    return {
      kind: "rejected",
      problems: [{ row: null, message: `The sheet has ${rows.length} rows; upload at most ${LIMITS.costSheetRows}.` }],
    };
  }
  const seen = new Map<string, number>();
  const costs: SheetCost[] = [];
  const problems: CostProblem[] = [];
  let blank = 0;
  rows.forEach(({ row, cells }) => {
    const cost = (cells[costAt] ?? "").trim();
    if (cost === "") {
      blank += 1;
      return;
    }
    const checked = checkRow({ row, productId: (cells[productAt] ?? "").trim(), cost }, seen);
    if ("message" in checked) problems.push(checked);
    else costs.push(checked);
  });
  if (problems.length > 0) return { kind: "rejected", problems: problems.slice(0, LIMITS.costSheetErrorsShown) };
  if (costs.length === 0) {
    return {
      kind: "rejected",
      problems: [{ row: null, message: "The sheet has no costs to save. Fill in cost_inr." }],
    };
  }
  return { kind: "parsed", costs, blank };
}

const FORMULA_START = /^[=+\-@\t\r]/;

function inertText(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `${QUOTE}${value.replaceAll(QUOTE, QUOTE + QUOTE)}${QUOTE}` : value;
}

export function costTemplate(
  products: readonly { readonly productId: string; readonly title: string; readonly costPaise: number | null }[],
): string {
  const head = [COST_COLUMNS.product, COST_COLUMNS.title, COST_COLUMNS.cost].join(",");
  const lines = products.map((product) =>
    [
      csvCell(product.productId),
      csvCell(inertText(product.title)),
      product.costPaise === null ? "" : (product.costPaise / PAISE_PER_RUPEE).toFixed(2),
    ].join(","),
  );
  return `${[head, ...lines].join("\r\n")}\r\n`;
}

export function unknownProducts(costs: readonly SheetCost[], productIds: readonly string[]): CostProblem[] {
  const unknown = new Set(productIds);
  return costs
    .filter((cost) => unknown.has(cost.productId))
    .slice(0, LIMITS.costSheetErrorsShown)
    .map((cost) => ({
      row: cost.row,
      message: `Row ${cost.row}: product ${cost.productId} is not in this client's catalog.`,
    }));
}

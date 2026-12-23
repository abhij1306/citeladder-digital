export type CsvRecord = { readonly row: number; readonly cells: readonly string[] };

export type CsvParse =
  | { readonly kind: "parsed"; readonly records: readonly CsvRecord[] }
  | { readonly kind: "unterminated"; readonly row: number };

const QUOTE = '"';

type CsvState = { records: string[][]; record: string[]; cell: string; quoted: boolean };

function step(state: CsvState, text: string, index: number): number {
  const char = text.charAt(index);
  if (state.quoted) {
    if (char === QUOTE && text.charAt(index + 1) === QUOTE) {
      state.cell += QUOTE;
      return index + 2;
    }
    if (char === QUOTE) state.quoted = false;
    else state.cell += char;
    return index + 1;
  }
  if (char === QUOTE) state.quoted = true;
  else if (char === ",") {
    state.record.push(state.cell);
    state.cell = "";
  } else if (char === "\n") {
    state.records.push([...state.record, state.cell]);
    state.record = [];
    state.cell = "";
  } else if (char !== "\r") state.cell += char;
  return index + 1;
}

export function parseCsv(text: string): CsvParse {
  const source = text.replace(/^\uFEFF/, "");
  const state: CsvState = { records: [], record: [], cell: "", quoted: false };
  let index = 0;
  while (index < source.length) index = step(state, source, index);
  state.records.push([...state.record, state.cell]);
  if (state.quoted) return { kind: "unterminated", row: state.records.length };
  return {
    kind: "parsed",
    records: state.records
      .map((cells, at) => ({ row: at + 1, cells }))
      .filter((record) => record.cells.some((value) => value.trim() !== "")),
  };
}

const FORMULA_START = /^[=+\-@\t\r]/;

export function inertText(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value;
}

export function plainText(value: string): string {
  return value.startsWith("'") && FORMULA_START.test(value.slice(1)) ? value.slice(1) : value;
}

export function csvCell(value: string): string {
  return /[",\n\r]/.test(value) ? `${QUOTE}${value.replaceAll(QUOTE, QUOTE + QUOTE)}${QUOTE}` : value;
}

export function csvText(records: readonly (readonly string[])[]): string {
  return `${records.map((cells) => cells.map((value) => csvCell(inertText(value))).join(",")).join("\r\n")}\r\n`;
}

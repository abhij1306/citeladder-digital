import {
  hostOf,
  leadStageOf,
  leadWord,
  LIMITS,
  parseCsv,
  zonedInstant,
  type CsvRecord,
  type LeadStage,
} from "@citeladder/core";
import { z } from "zod";
import { boundedReason, reportDay, rupees, type ReportRejection } from "./report-formats.ts";

export type LeadRow = {
  readonly leadRef: string;
  readonly createdAt: Date;
  readonly stage: LeadStage;
  readonly qualifiedAt: Date | null;
  readonly wonAt: Date | null;
  readonly valuePaise: number | null;
  readonly sourceLabel: string | null;
  readonly utmSource: string | null;
  readonly utmMedium: string | null;
  readonly utmCampaign: string | null;
  readonly referrerDomain: string | null;
  readonly campaignId: string | null;
  readonly campaignName: string | null;
};

export type LeadParse =
  | { readonly kind: "parsed"; readonly rows: readonly LeadRow[] }
  | { readonly kind: "unknown_stages"; readonly rowsRead: number; readonly words: readonly string[] }
  | {
      readonly kind: "rejected";
      readonly rowsRead: number;
      readonly rowsRejected: number;
      readonly rejections: readonly ReportRejection[];
    };

const COLUMN_WORDS = {
  leadRef: ["leadid", "recordid", "leadnumber", "dealid", "opportunityid", "contactid", "id"],
  createdAt: ["createdat", "createdtime", "createdate", "createddate", "createdon", "leaddate", "created", "date"],
  stage: ["stage", "leadstage", "leadstatus", "dealstage", "pipelinestage", "lifecyclestage", "status"],
  qualifiedAt: ["qualifiedat", "qualifieddate", "qualifiedon"],
  wonAt: ["wonat", "wondate", "wonon", "converteddate", "closedate", "closingdate"],
  value: ["value", "dealvalue", "dealamount", "amount", "revenue"],
  sourceLabel: ["leadsource", "source", "originalsource"],
  utmSource: ["utmsource"],
  utmMedium: ["utmmedium"],
  utmCampaign: ["utmcampaign"],
  referrerDomain: ["referrerdomain", "referrer"],
  campaignId: ["campaignid", "adcampaignid"],
  campaignName: ["campaignname", "campaign", "leadcampaign"],
} as const;
type Column = keyof typeof COLUMN_WORDS;

const REQUIRED: Readonly<Record<"leadRef" | "createdAt" | "stage", string>> = {
  leadRef: "Lead ID",
  createdAt: "Created date",
  stage: "Stage",
};

const EMAIL = /[^\s@]@[^\s@.]+\.[^\s@]/;
const MOBILE = /^(?:\+?91|0)?[\s-]?[6-9]\d{4}[\s-]?\d{5}$/;
const SERIAL = /^[1-9]\d*$/;
const CLOCK = /^[ T] ?(\d{1,2}):(\d{2})(?::[0-5]\d(?:\.\d+)?)? ?(am|pm)?$/i;
const DAY_LENGTH = 10;
const NOON_HOURS = 12;

function bounded(bytes: number) {
  return z
    .string()
    .trim()
    .refine((value) => Buffer.byteLength(value) <= bytes, "is too long")
    .refine((value) => !EMAIL.test(value), "holds an email address")
    .transform((value) => (value === "" ? null : value));
}

const label = bounded(LIMITS.externalIdBytes);
const longLabel = bounded(LIMITS.externalTextBytes);

function hourOf(hour: number, half: string | undefined): number | null {
  if (half === undefined) return hour > 23 ? null : hour;
  if (hour < 1 || hour > NOON_HOURS) return null;
  return (hour % NOON_HOURS) + (half.toLowerCase() === "pm" ? NOON_HOURS : 0);
}

function minutesOf(text: string): number | null {
  if (text === "") return 0;
  const clock = CLOCK.exec(text);
  if (clock === null) return null;
  const hour = hourOf(Number(clock[1]), clock[3]);
  const minute = Number(clock[2]);
  return hour === null || minute > 59 ? null : hour * 60 + minute;
}

function instantOf(value: string, timeZone: string): Date | null {
  if (/(?:Z|[+-]\d{2}:?\d{2})$/.test(value) && value.includes("T")) {
    const parsed = z.iso.datetime({ offset: true }).safeParse(value);
    return parsed.success ? new Date(parsed.data) : null;
  }
  const text = value.replaceAll(/\s+/g, " ");
  const day = reportDay.safeParse(text.slice(0, DAY_LENGTH));
  const minutes = minutesOf(text.slice(DAY_LENGTH));
  return day.success && minutes !== null ? zonedInstant(day.data, minutes, timeZone) : null;
}

function moment(timeZone: string) {
  return z
    .string()
    .trim()
    .transform((value, ctx) => {
      if (value === "") return null;
      const instant = instantOf(value, timeZone);
      if (instant !== null) return instant;
      ctx.addIssue({ code: "custom", message: "is not a date such as 2026-11-30 or 30-11-2026 14:30" });
      return z.NEVER;
    });
}

const amount = z
  .string()
  .trim()
  .transform((value) => (value === "" ? null : value.replace(/^(?:Rs\.?|INR)\s*/i, "")))
  .pipe(rupees.nullable());

type Reader = {
  readonly timeZone: string;
  readonly now: Date;
  readonly stages: ReadonlyMap<string, LeadStage>;
};

function rowSchema(reader: Reader) {
  const at = moment(reader.timeZone);
  return z
    .object({
      leadRef: label
        .pipe(z.string("is empty"))
        .refine((value) => !value.includes("@"), "holds an @ sign, so it may be an email address"),
      createdAt: at.pipe(z.date("is empty")).refine((value) => value <= reader.now, "is in the future"),
      stage: z.string(),
      qualifiedAt: at,
      wonAt: at,
      value: z.string(),
      sourceLabel: label,
      utmSource: label,
      utmMedium: label,
      utmCampaign: label,
      referrerDomain: z.string().transform(hostOf).pipe(label.nullable()),
      campaignId: label,
      campaignName: longLabel,
    })
    .transform((row, ctx): LeadRow => {
      const { value, stage: word, ...rest } = row;
      const stage = leadStageOf(word, reader.stages);
      if (stage === null) {
        ctx.addIssue({ code: "custom", path: ["stage"], message: "is not a known stage" });
        return z.NEVER;
      }
      if (stage !== "won") {
        return { ...rest, stage, wonAt: null, valuePaise: null, qualifiedAt: qualifiedDate(stage, row.qualifiedAt) };
      }
      const paid = amount.safeParse(value);
      if (!paid.success) {
        ctx.addIssue({ code: "custom", path: ["value"], message: "is not a rupee amount, such as 1499 or 1499.50" });
        return z.NEVER;
      }
      return { ...rest, stage, valuePaise: paid.data };
    });
}

function qualifiedDate(stage: LeadStage, at: Date | null): Date | null {
  return stage === "new" || stage === "contacted" ? null : at;
}

function columnPositions(header: readonly string[]): ReadonlyMap<Column, number> {
  const words = header.map((name) => leadWord(name));
  const entries = Object.entries(COLUMN_WORDS) as [Column, readonly string[]][];
  return new Map(
    entries.map(([column, names]) => [column, names.map((name) => words.indexOf(name)).find((at) => at !== -1) ?? -1]),
  );
}

function rejectedFile(row: number, reason: string, rowsRead = 0): LeadParse {
  return { kind: "rejected", rowsRead, rowsRejected: rowsRead, rejections: [{ row, reason: boundedReason(reason) }] };
}

const COLUMN_NAMES: Readonly<Record<string, string>> = {
  ...REQUIRED,
  qualifiedAt: "Qualified date",
  wonAt: "Won date",
  value: "Value",
  sourceLabel: "Source",
  utmSource: "UTM source",
  utmMedium: "UTM medium",
  utmCampaign: "UTM campaign",
  referrerDomain: "Referrer",
  campaignId: "Campaign ID",
  campaignName: "Campaign name",
};

function issuesOf(error: z.ZodError): string {
  return error.issues.map((issue) => `${COLUMN_NAMES[String(issue.path[0])] ?? "Row"} ${issue.message}`).join("; ");
}

function unknownStages(
  records: readonly CsvRecord[],
  input: { readonly at: number; readonly stages: ReadonlyMap<string, LeadStage> },
): readonly string[] {
  const words = new Map(
    records.map((record) => {
      const word = (record.cells[input.at] ?? "").trim();
      return [leadWord(word), word];
    }),
  );
  return [...words]
    .filter(([key, word]) => key !== "" && leadStageOf(word, input.stages) === null)
    .map(([, word]) => word);
}

function parseRows(
  records: readonly CsvRecord[],
  input: { readonly columns: ReadonlyMap<Column, number>; readonly reader: Reader },
): LeadParse {
  const schema = rowSchema(input.reader);
  const seen = new Map<string, number>();
  const rows: LeadRow[] = [];
  const rejections: ReportRejection[] = [];
  for (const record of records) {
    const cells = Object.fromEntries([...input.columns].map(([column, at]) => [column, record.cells[at] ?? ""]));
    const parsed = schema.safeParse(cells);
    if (!parsed.success) {
      rejections.push({ row: record.row, reason: boundedReason(issuesOf(parsed.error)) });
      continue;
    }
    const first = seen.get(parsed.data.leadRef);
    if (first === undefined) {
      seen.set(parsed.data.leadRef, record.row);
      rows.push(parsed.data);
    } else rejections.push({ row: record.row, reason: `repeats the lead ID of row ${first}` });
  }
  if (rejections.length === 0) return { kind: "parsed", rows };
  return {
    kind: "rejected",
    rowsRead: records.length,
    rowsRejected: rejections.length,
    rejections: rejections.slice(0, LIMITS.reportRejectedRows),
  };
}

function holdPhoneNumbers(refs: readonly string[]): boolean {
  const mobiles = refs.filter((ref) => MOBILE.test(ref)).length;
  if (mobiles === 0) return false;
  return mobiles * 2 > refs.length || !refs.every((ref) => SERIAL.test(ref));
}

export function parseLeads(csvText: string, reader: Reader): LeadParse {
  const csv = parseCsv(csvText);
  if (csv.kind === "unterminated") return rejectedFile(csv.row, "A quoted cell is never closed.");
  const [head, ...records] = csv.records;
  if (head === undefined || records.length === 0) {
    return rejectedFile(0, "The file has no data rows under a header row.");
  }
  const count = records.length;
  if (count > LIMITS.leadRows) {
    return rejectedFile(0, `The file has ${count} rows; upload at most ${LIMITS.leadRows}.`, count);
  }
  const columns = columnPositions(head.cells);
  const missing = Object.entries(REQUIRED).filter(([column]) => columns.get(column as Column) === -1);
  if (missing.length > 0) {
    return rejectedFile(head.row, `Missing columns: ${missing.map(([, name]) => name).join(", ")}`, count);
  }
  const refs = columns.get("leadRef") ?? -1;
  if (holdPhoneNumbers(records.map((record) => (record.cells[refs] ?? "").trim()))) {
    return rejectedFile(
      head.row,
      "The lead ID column holds phone numbers. Use the CRM's own record ID so no contact details are stored.",
      count,
    );
  }
  const words = unknownStages(records, { at: columns.get("stage") ?? -1, stages: reader.stages });
  if (words.length > LIMITS.leadStageWords || words.some((word) => word.length > LIMITS.leadStageWordChars)) {
    return rejectedFile(head.row, "The stage column holds too many different values to be pipeline stages.", count);
  }
  if (words.length > 0) return { kind: "unknown_stages", rowsRead: count, words };
  return parseRows(records, { columns, reader });
}

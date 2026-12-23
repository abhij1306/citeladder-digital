import { createHash } from "node:crypto";
import {
  COPY_FIELD_CHARS,
  COPY_FIELD_NAMES,
  COPY_FIELDS,
  csvText,
  LIMITS,
  parseCsv,
  plainText,
} from "@citeladder/core";
import type { CopyField, CsvRecord } from "@citeladder/core";
import type { AdAssetRow, AdDraftDetail, DraftCampaign } from "@citeladder/db";
import { z } from "zod";

export const AD_SHEET_COLUMNS = ["campaign", "ad_set", "visual", ...COPY_FIELDS, "url"] as const;
type Column = (typeof AD_SHEET_COLUMNS)[number];

export const adSheetSchema = z
  .object({ csv: z.string().min(1).max(LIMITS.adSheetBytes), replace: z.boolean(), import_id: z.uuid() })
  .strict();

const UUID_PARTS = /^(.{8})(.{4})(.{3})(.{3})(.{12}).*$/;

export function sheetItemId(input: { readonly importId: string; readonly csv: string; readonly row: number }): string {
  const digest = createHash("sha256")
    .update(JSON.stringify([input.importId, input.row, input.csv]))
    .digest("hex");
  return digest.replace(UUID_PARTS, "$1-$2-8$3-a$4-$5");
}

export type SheetProblem = { readonly row: number | null; readonly message: string };
export type SheetAd = {
  readonly row: number;
  readonly campaignRef: string;
  readonly adSetRef: string;
  readonly assetId: string;
  readonly url: string;
} & Readonly<Record<CopyField, string>>;

export type AdSheet =
  | { readonly kind: "parsed"; readonly ads: readonly SheetAd[] }
  | { readonly kind: "rejected"; readonly problems: readonly SheetProblem[] };

export const sheetResultSchema = z.object({
  result: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("added"),
      ads: z.number().int(),
      ad_sets: z.number().int(),
      confirmed: z.boolean(),
    }),
    z.object({
      kind: z.literal("rejected"),
      problems: z.array(z.object({ row: z.number().int().nullable(), message: z.string() })),
    }),
  ]),
});
export type SheetResult = z.infer<typeof sheetResultSchema>["result"];

export type SheetVisual = {
  readonly id: string;
  readonly label: string;
  readonly fileName: string | null;
  readonly launchable: boolean;
};

export type SheetContext = {
  readonly campaigns: readonly DraftCampaign[];
  readonly visuals: readonly SheetVisual[];
};

export function visualLabel(assets: readonly Pick<AdAssetRow, "id">[], id: string): string {
  return `Visual ${assets.findIndex((asset) => asset.id === id) + 1}`;
}

export function sheetVisuals(assets: readonly AdAssetRow[]): readonly SheetVisual[] {
  return assets
    .filter((asset) => asset.accepted && !asset.discarded)
    .map((asset) => ({
      id: asset.id,
      label: visualLabel(assets, asset.id),
      fileName: asset.fileName,
      launchable: asset.kind === "image" || asset.hasCover,
    }));
}

type Read<T> = { readonly kind: "ok"; readonly value: T } | { readonly kind: "bad"; readonly message: string };

const ok = <T>(value: T): Read<T> => ({ kind: "ok", value });
const bad = (message: string): Read<never> => ({ kind: "bad", message });

const ID = /^(?:meta:)?(\d{1,30})$/;
const ROUNDED = /^\d(?:\.\d+)?e\+?\d+$/i;
const WEB_ADDRESS = z.url({ protocol: /^https?$/ }).max(LIMITS.externalTextBytes - LIMITS.adUtmReserveBytes);
const plain = (text: string) => text.trim().toLowerCase();

function readAdSet(value: string): Read<string> {
  if (value === "") return bad("ad_set is empty");
  if (ROUNDED.test(value)) {
    return bad(`ad_set "${value}" was rounded by the spreadsheet. Write it as meta: and then the full id`);
  }
  const id = ID.exec(value)?.[1];
  return id === undefined ? bad(`ad_set "${value}" is not an ad set id, such as meta:120000002001`) : ok(`meta:${id}`);
}

function readCampaign(value: string, campaigns: readonly DraftCampaign[]): Read<string> {
  if (value === "") return bad("campaign is empty");
  if (ROUNDED.test(value)) {
    return bad(`campaign "${value}" was rounded by the spreadsheet. Use the campaign's name instead`);
  }
  const id = ID.exec(value)?.[1];
  const byRef = campaigns.find((campaign) => campaign.ref === `meta:${id ?? ""}`);
  if (byRef !== undefined) return ok(byRef.ref);
  const named = campaigns.filter((campaign) => plain(campaign.name) === plain(value));
  if (named.length > 1) return bad(`${named.length} campaigns are named "${value}". Use the campaign's id instead`);
  const [only] = named;
  return only === undefined ? bad(`campaign "${value}" is not one of this client's Meta campaigns`) : ok(only.ref);
}

function readVisual(value: string, visuals: readonly SheetVisual[]): Read<string> {
  if (value === "") return bad("visual is empty");
  const named = visuals.filter((visual) => visual.fileName !== null && plain(visual.fileName) === plain(value));
  const found = named.length > 0 ? named : visuals.filter((visual) => plain(visual.label) === plain(value));
  if (found.length > 1) return bad(`${found.length} visuals are named "${value}". Use the visual's number instead`);
  const [only] = found;
  if (only === undefined) return bad(`visual "${value}" is not an accepted visual in this draft. Upload it first`);
  return only.launchable ? ok(only.id) : bad(`visual "${value}" is a video with no cover image. Add a cover first`);
}

function readCopy(field: CopyField, value: string): Read<string> {
  if (value === "") return bad(`${field} is empty`);
  const max = COPY_FIELD_CHARS[field];
  return value.length > max
    ? bad(`${COPY_FIELD_NAMES[field]} has ${value.length} characters; the most is ${max}`)
    : ok(value);
}

function readUrl(value: string): Read<string> {
  if (value === "") return bad("url is empty");
  return WEB_ADDRESS.safeParse(value).success
    ? ok(value)
    : bad(`url "${value.slice(0, LIMITS.actionRefChars)}" is not a full web address, starting with https://`);
}

type Cells = Readonly<Record<Column, string>>;

function readRow(row: number, cells: Cells, context: SheetContext): SheetAd | readonly SheetProblem[] {
  const read = {
    campaign: readCampaign(cells.campaign, context.campaigns),
    adSet: readAdSet(cells.ad_set),
    visual: readVisual(cells.visual, context.visuals),
    primary: readCopy("primary_text", cells.primary_text),
    headline: readCopy("headline", cells.headline),
    description: readCopy("description", cells.description),
    url: readUrl(cells.url),
  };
  const { campaign, adSet, visual, primary, headline, description, url } = read;
  if (
    campaign.kind === "ok" &&
    adSet.kind === "ok" &&
    visual.kind === "ok" &&
    primary.kind === "ok" &&
    headline.kind === "ok" &&
    description.kind === "ok" &&
    url.kind === "ok"
  ) {
    return {
      row,
      campaignRef: campaign.value,
      adSetRef: adSet.value,
      assetId: visual.value,
      primary_text: primary.value,
      headline: headline.value,
      description: description.value,
      url: url.value,
    };
  }
  return Object.values(read).flatMap((cell) =>
    cell.kind === "bad" ? [{ row, message: `Row ${row}: ${cell.message}.` }] : [],
  );
}

function acrossRows(ads: readonly SheetAd[]): SheetProblem[] {
  const problems: SheetProblem[] = [];
  const seen = new Map<string, number>();
  const campaignOf = new Map<string, SheetAd>();
  for (const ad of ads) {
    const key = JSON.stringify([ad.adSetRef, ad.assetId, ad.primary_text, ad.headline, ad.description, ad.url]);
    const first = seen.get(key);
    if (first !== undefined) {
      problems.push({ row: ad.row, message: `Row ${ad.row}: the same ad is already on row ${first}.` });
    }
    seen.set(key, first ?? ad.row);
    const earlier = campaignOf.get(ad.adSetRef);
    if (earlier !== undefined && earlier.campaignRef !== ad.campaignRef) {
      problems.push({
        row: ad.row,
        message: `Row ${ad.row}: ad set ${ad.adSetRef} has a different campaign on row ${earlier.row}.`,
      });
    }
    campaignOf.set(ad.adSetRef, earlier ?? ad);
  }
  return problems;
}

function rejected(problems: readonly SheetProblem[]): AdSheet {
  const shown = problems.slice(0, LIMITS.adSheetErrorsShown);
  const more = problems.length - shown.length;
  return {
    kind: "rejected",
    problems: more === 0 ? shown : [...shown, { row: null, message: `${more} more problems are not shown.` }],
  };
}

const rejectedSheet = (row: number | null, message: string) => rejected([{ row, message }]);

function columnsOf(head: CsvRecord | undefined): ReadonlyMap<Column, number> | readonly Column[] {
  const names = (head?.cells ?? []).map((name) => name.trim().toLowerCase().replaceAll(/\s+/g, "_"));
  const missing = AD_SHEET_COLUMNS.filter((column) => !names.includes(column));
  return missing.length > 0 ? missing : new Map(AD_SHEET_COLUMNS.map((column) => [column, names.indexOf(column)]));
}

export function parseAdSheet(text: string, context: SheetContext): AdSheet {
  if (text.includes("\uFFFD")) {
    return rejectedSheet(null, "Some characters could not be read. Save the sheet as CSV UTF-8 and upload it again.");
  }
  const csv = parseCsv(text);
  if (csv.kind === "unterminated") return rejectedSheet(csv.row, `Row ${csv.row}: a quoted cell is never closed.`);
  const [head, ...rows] = csv.records;
  const columns = columnsOf(head);
  if (!(columns instanceof Map)) {
    return rejectedSheet(head?.row ?? 1, `The first row must name every column. Missing: ${[...columns].join(", ")}.`);
  }
  if (rows.length === 0) return rejectedSheet(null, "The sheet has no ads. Add one row for each ad.");
  if (rows.length > LIMITS.adDraftItems) {
    return rejectedSheet(null, `The sheet has ${rows.length} ads; a draft holds at most ${LIMITS.adDraftItems}.`);
  }
  const read = rows.map(({ row, cells }) => {
    const cell = (column: Column) => plainText((cells[columns.get(column) ?? -1] ?? "").trim());
    return readRow(
      row,
      {
        campaign: cell("campaign"),
        ad_set: cell("ad_set"),
        visual: cell("visual"),
        primary_text: cell("primary_text"),
        headline: cell("headline"),
        description: cell("description"),
        url: cell("url"),
      },
      context,
    );
  });
  const ads = read.filter((entry): entry is SheetAd => "row" in entry);
  const problems = [...read.flatMap((entry) => ("row" in entry ? [] : entry)), ...acrossRows(ads)];
  return problems.length > 0 ? rejected(problems) : { kind: "parsed", ads };
}

export type AdSetRows = {
  readonly campaign: string;
  readonly ad_set: string;
  readonly ads: number;
  readonly row: number;
};

export function adSetRows(ads: readonly SheetAd[]): readonly AdSetRows[] {
  const adSets = new Map<string, AdSetRows>();
  for (const ad of ads) {
    const known = adSets.get(ad.adSetRef);
    adSets.set(ad.adSetRef, {
      campaign: ad.campaignRef,
      ad_set: ad.adSetRef,
      ads: (known?.ads ?? 0) + 1,
      row: known?.row ?? ad.row,
    });
  }
  return [...adSets.values()];
}

export function adSheetTemplate(input: {
  readonly draft: Pick<AdDraftDetail, "campaignRef" | "adSetRef" | "copy" | "assets">;
  readonly campaigns: readonly DraftCampaign[];
  readonly url: string;
}): string {
  const { draft, campaigns, url } = input;
  const name = campaigns.find((campaign) => campaign.ref === draft.campaignRef)?.name;
  const unique =
    name !== undefined && campaigns.filter((campaign) => plain(campaign.name) === plain(name)).length === 1;
  const visuals = sheetVisuals(draft.assets);
  const copy = COPY_FIELDS.map((field) => draft.copy?.[field][0]?.text ?? "");
  const rows = visuals.map((visual) => {
    const repeated = visuals.filter((other) => plain(other.fileName ?? "") === plain(visual.fileName ?? "")).length > 1;
    const file = visual.fileName === null || repeated ? visual.label : visual.fileName;
    return [unique ? name : draft.campaignRef, draft.adSetRef, file, ...copy, url];
  });
  return csvText([[...AD_SHEET_COLUMNS], ...rows]);
}

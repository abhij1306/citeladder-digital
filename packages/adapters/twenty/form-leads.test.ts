import { createLogger, type FormLead } from "@citeladder/core";
import { beforeEach, describe, expect, it } from "vitest";
import { engineHttp } from "../kit/index.ts";
import { NO_WAIT } from "../kit/testing.ts";
import { addFormLeads } from "./form-leads.ts";
import { FORM_LEAD_FIELDS, LEAD_FIELDS } from "./schemas.ts";

type Row = Readonly<Record<string, unknown>>;
type Deal = Row & { readonly id: string; readonly createdAt: string; readonly adLeadId: string | null; readonly deletedAt: string | null };
const DUPLICATE = { statusCode: 400, messages: ["A duplicate entry was detected"] };
const BAD_PHONE = { statusCode: 400, code: "INVALID_PHONE_NUMBER" };

let people: Row[];
let dealRows: Deal[];
let logged: string[];

const answer = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const pageInfo = { hasNextPage: false, endCursor: null };
const quoted = (filter: string) => /"%?([^"]+)"/.exec(filter)?.[1] ?? "";

function twentyApi(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input);
  const filter = url.searchParams.get("filter") ?? "";
  const body: Row = typeof init?.body === "string" ? JSON.parse(init.body) : {};
  switch (`${init?.method ?? "GET"} ${url.pathname}`) {
    case "GET /rest/metadata/objects":
      return answer({ data: [{ id: "o", nameSingular: "opportunity" }] });
    case "GET /rest/metadata/objects/o": {
      const fields = [...LEAD_FIELDS, ...FORM_LEAD_FIELDS].map(({ name, type }) => ({ id: name, name, type }));
      return answer({ id: "o", nameSingular: "opportunity", fields });
    }
    case "GET /rest/people":
      return answer({
        data: { people: people.filter((row) => JSON.stringify(row).includes(quoted(filter))) },
        pageInfo,
      });
    case "POST /rest/people": {
      const text = JSON.stringify(body);
      if (text.includes('"+12"')) return answer(BAD_PHONE, 400);
      if (text.includes("erased@example.com")) return answer(DUPLICATE, 400);
      people.push({ id: `p${people.length + 1}`, ...body });
      return answer({ data: { createPerson: { id: `p${people.length}` } } });
    }
    case "GET /rest/opportunities": {
      const deleted = filter.includes("deletedAt");
      const person = filter.includes("pointOfContactId") ? quoted(filter) : null;
      const from = /createdAt\[gte\]:"([^"]+)"/.exec(filter)?.[1] ?? "";
      const rows = dealRows.filter(
        (row) =>
          (row.deletedAt !== null) === deleted &&
          row.createdAt >= from &&
          (person === null || row["pointOfContactId"] === person),
      );
      return answer({ data: { opportunities: rows }, pageInfo });
    }
    case "POST /rest/opportunities": {
      const id = `d${dealRows.length + 1}`;
      dealRows.push({ id, createdAt: "", adLeadId: null, deletedAt: null, ...body });
      return answer({ data: { createOpportunity: { id } } });
    }
    default:
      return Promise.reject(new Error(`unexpected ${init?.method ?? "GET"} ${url.pathname}`));
  }
}

const lead = (id: string, contact: Partial<FormLead["contact"]>): FormLead => ({
  platform: "meta",
  id,
  createdAt: new Date("2026-12-20T05:00:00Z"),
  campaignId: "120000001001",
  contact: { firstName: "Asha", lastName: "Rao", email: null, phone: null, ...contact },
});

const add = (leads: readonly FormLead[]) =>
  addFormLeads(
    {
      http: engineHttp(
        { engine: "twenty", baseUrl: "http://twenty.test", headers: {} },
        { fetch: twentyApi, logger: createLogger("form-leads-test", (line) => logged.push(line)), retry: NO_WAIT },
      ),
      contactKey: (value) => value,
    },
    leads,
  );

describe("form leads in Twenty", () => {
  beforeEach(() => {
    people = [];
    dealRows = [];
    logged = [];
  });

  it("adds the person without any opt-in and a deal with its source, and does so once", async () => {
    const leads = [lead("1", { email: "asha@example.com", phone: "+919810000001" })];
    expect(await add(leads)).toEqual({ added: 1, known: 0, refused: 0 });
    expect(people).toEqual([
      {
        id: "p1",
        name: { firstName: "Asha", lastName: "Rao" },
        emails: { primaryEmail: "asha@example.com" },
        phones: { primaryPhoneNumber: "+919810000001" },
      },
    ]);
    expect(dealRows).toMatchObject([
      {
        name: "Asha Rao",
        createdAt: "2026-12-20T05:00:00.000Z",
        leadSource: "Meta lead form",
        adLeadId: "meta:1",
        adCampaignId: "120000001001",
        pointOfContactId: "p1",
      },
    ]);
    expect(await add(leads)).toEqual({ added: 0, known: 1, refused: 0 });
    expect(logged.join("\n")).not.toMatch(/asha|9810000001/i);
  });

  it("does not bring back a lead the team deleted", async () => {
    dealRows = [{ id: "d1", createdAt: "2026-12-20T05:00:00.000Z", adLeadId: "meta:1", deletedAt: "2026-12-21T05:00:00Z" }];
    expect(await add([lead("1", { email: "asha@example.com" })])).toEqual({ added: 0, known: 1, refused: 0 });
    expect(people).toEqual([]);
  });

  it("skips a person whose deal another tool already added, and gives an old customer a new deal", async () => {
    const phones = { primaryPhoneNumber: "9810000001", primaryPhoneCallingCode: "+91" };
    people = [{ id: "p1", phones }];
    const deal = { id: "d1", adLeadId: null, deletedAt: null, pointOfContactId: "p1" };
    dealRows = [{ ...deal, createdAt: "2026-12-20T04:00:00.000Z" }];
    expect(await add([lead("1", { phone: "+919810000001" })])).toMatchObject({ known: 1 });
    dealRows = [{ ...deal, createdAt: "2026-12-01T04:00:00.000Z" }];
    expect(await add([lead("1", { phone: "+919810000001" })])).toMatchObject({ added: 1 });
    expect(people).toHaveLength(1);
    expect(dealRows).toMatchObject([{ id: "d1" }, { adLeadId: "meta:1", pointOfContactId: "p1" }]);
  });

  it("tells apart numbers that differ only in their country, and knows an Indian number saved without one", async () => {
    people = [
      { id: "uk", phones: { primaryPhoneNumber: "7911123456", primaryPhoneCallingCode: "+44" } },
      { id: "sg", phones: { primaryPhoneNumber: "91234567", primaryPhoneCallingCode: "+65" } },
      { id: "in", phones: { primaryPhoneNumber: "9810000001", primaryPhoneCallingCode: "" } },
    ];
    const phones = ["+917911123456", "+6591234567", "+919810000001"];
    await add(phones.map((phone, at) => lead(`${at}`, { phone })));
    expect(dealRows.map((row) => row["pointOfContactId"])).toEqual(["p4", "sg", "in"]);
  });

  it("keeps a lead whose phone is invalid, and leaves out a person Twenty refuses to add again", async () => {
    const leads = [lead("1", { phone: "+12" }), lead("2", { email: "erased@example.com" })];
    expect(await add(leads)).toEqual({ added: 1, known: 0, refused: 1 });
    expect(people).toEqual([{ id: "p1", name: { firstName: "Asha", lastName: "Rao" } }]);
  });
});

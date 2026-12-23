import { createLogger, LIMITS } from "@citeladder/core";
import type { Fetch } from "@citeladder/core/http";
import type { Database } from "@citeladder/db";
import { describe, expect, it } from "vitest";
import { sourceBasesFromEnv, type DirectDeps } from "./access.ts";
import { googleFormLeads, metaFormLeads } from "./form-leads.ts";

const SINCE = new Date("2026-12-19T05:00:00Z");
const meta = { source: "facebook_marketing", accountId: "900", token: "EAAB-meta-token" } as const;
const google = {
  source: "google_ads",
  customerId: "1234567890",
  managerId: null,
  login: { kind: "oauth", clientId: "c", clientSecret: "client-secret", refreshToken: "refresh-token" },
} as const;

function reading(route: (url: URL, body: string) => unknown) {
  const asked: { readonly url: URL; readonly body: string }[] = [];
  const logged: string[] = [];
  const fetch: Fetch = (input, init) => {
    const call = { url: new URL(input), body: typeof init?.body === "string" ? init.body : "" };
    asked.push(call);
    return Promise.resolve(new Response(JSON.stringify(route(call.url, call.body))));
  };
  const deps: DirectDeps = {
    db: {} as Database,
    box: null,
    bases: sourceBasesFromEnv({ NODE_ENV: "test" }),
    http: {
      fetch,
      logger: createLogger("form-leads-test", (line) => logged.push(line)),
      retry: { attempts: 1, baseDelayMs: 1, sleep: () => Promise.resolve() },
      timeoutMs: 1_000,
    },
    now: () => SINCE,
  };
  return { asked, logged, input: { deps, since: SINCE } };
}

const answers = (email: string) => [
  { name: "full_name", values: ["Asha Rao"] },
  { name: "email", values: [email] },
];

describe("Meta form leads", () => {
  it("reads new leads of lead campaigns only, across pages, and leaves out Meta's test leads", async () => {
    const run = reading((url) => {
      if (url.pathname.endsWith("/act_900/ads")) {
        return {
          data: [
            { id: "11", campaign: { id: "1", objective: "OUTCOME_LEADS" } },
            { id: "12", campaign: { id: "2", objective: "OUTCOME_SALES" } },
          ],
        };
      }
      if (url.searchParams.get("after") === "next") {
        return { data: [{ id: "l2", created_time: "2026-12-20T06:00:00+0000", field_data: answers("b@example.com") }] };
      }
      return {
        data: [
          { id: "l1", created_time: "2026-12-20T05:00:00+0000", field_data: answers("a@example.com") },
          {
            id: "l0",
            created_time: "2026-12-20T05:00:00+0000",
            field_data: answers("<test lead: dummy data for email>"),
          },
        ],
        paging: { cursors: { after: "next" }, next: "https://graph.facebook.com/next" },
      };
    });
    const leads = await metaFormLeads(meta, run.input);
    expect(leads.map((lead) => [lead.id, lead.campaignId, lead.createdAt.toISOString(), lead.contact.email])).toEqual([
      ["l1", "1", "2026-12-20T05:00:00.000Z", "a@example.com"],
      ["l2", "1", "2026-12-20T06:00:00.000Z", "b@example.com"],
    ]);
    const filters = run.asked.flatMap(({ url }) => url.searchParams.get("filtering") ?? []);
    expect(filters[0]).toBe(
      JSON.stringify([{ field: "time_created", operator: "GREATER_THAN", value: SINCE.getTime() / 1_000 }]),
    );
    expect(run.asked.some(({ url }) => url.pathname.endsWith("/12/leads"))).toBe(false);
    expect(run.logged.join("\n")).not.toMatch(/example\.com|Asha/);
  });

  it.each([
    ["more pages follow", { cursors: { after: "next" }, next: "https://graph.facebook.com/next" }],
    ["the last page passes the limit", {}],
  ])("refuses to read part of a very large account as if it were all of it: %s", async (_, paging) => {
    const run = reading(() => ({
      data: Array.from({ length: LIMITS.formLeadAds + 1 }, (_, index) => ({
        id: index,
        campaign: { id: "1", objective: "OUTCOME_LEADS" },
      })),
      paging,
    }));
    await expect(metaFormLeads(meta, run.input)).rejects.toThrow("more than 500");
  });
});

describe("Google form leads", () => {
  it("reads the submissions since the given day with the campaign and the account's own time zone", async () => {
    const run = reading((url) =>
      url.hostname === "oauth2.googleapis.com"
        ? { access_token: "t" }
        : {
            results: [
              {
                leadFormSubmissionData: {
                  id: "g1",
                  campaign: "customers/1234567890/campaigns/77",
                  submissionDateTime: "2026-12-20 10:30:00+05:30",
                  leadFormSubmissionFields: [
                    { fieldType: "FULL_NAME", fieldValue: "Asha Rao" },
                    { fieldType: "PHONE_NUMBER", fieldValue: "+919810000001" },
                  ],
                },
              },
            ],
          },
    );
    expect(await googleFormLeads(google, run.input)).toEqual([
      {
        platform: "google",
        id: "g1",
        createdAt: new Date("2026-12-20T05:00:00Z"),
        campaignId: "77",
        contact: { firstName: "Asha", lastName: "Rao", email: null, phone: "+919810000001" },
      },
    ]);
    expect(run.asked.at(-1)?.body).toContain("submission_date_time >= '2026-12-19 00:00:00'");
  });
});

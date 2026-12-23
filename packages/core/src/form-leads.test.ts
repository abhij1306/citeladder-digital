import { describe, expect, it } from "vitest";
import { formContact, LEAD_FORM_NAMES } from "./form-leads.ts";
import { indexLeadCampaigns, matchLead } from "./leads.ts";

describe("formContact", () => {
  it("reads Meta and Google answers, whichever way the name is asked", () => {
    expect(
      formContact([
        ["full_name", "Asha Rani Rao"],
        ["email", " Asha@Example.com "],
        ["phone_number", "+919810000001"],
      ]),
    ).toEqual({ firstName: "Asha", lastName: "Rani Rao", email: "asha@example.com", phone: "+919810000001" });
    expect(
      formContact([
        ["FIRST_NAME", "Asha"],
        ["LAST_NAME", "Rao"],
        ["WORK_EMAIL", "asha@example.com"],
        ["PHONE_NUMBER", "098100 00001"],
      ]),
    ).toEqual({ firstName: "Asha", lastName: "Rao", email: "asha@example.com", phone: "+919810000001" });
  });

  it("leaves out an email or phone that cannot be one", () => {
    expect(
      formContact([
        ["email", "not given"],
        ["phone_number", "12"],
      ]),
    ).toEqual({ firstName: "", lastName: "", email: null, phone: null });
  });
});

describe("LEAD_FORM_NAMES", () => {
  it("credits a form lead to its platform even when its campaign is not loaded", () => {
    const trail = {
      campaignId: "1",
      campaignName: null,
      utmCampaign: null,
      utmSource: null,
      utmMedium: null,
      referrerDomain: null,
    };
    const platforms = Object.values(LEAD_FORM_NAMES).map(
      (sourceLabel) => matchLead({ ...trail, sourceLabel }, indexLeadCampaigns([])).platform,
    );
    expect(platforms).toEqual(["meta", "google"]);
  });
});

import type { ConversionEvent, PageTestDecision, PageTestDesign } from "@citeladder/core";

export const DESIGN_LABELS: Readonly<Record<PageTestDesign, string>> = {
  before_after: "Before and after",
  two_pages: "Two pages",
  entered: "Split test in another tool",
};

export const GOAL_LABELS: Readonly<Record<ConversionEvent, string>> = {
  purchase: "Purchase",
  generate_lead: "Enquiry form sent",
  click_to_call: "Phone link tapped",
};

export const DECISION_LABELS: Readonly<Record<PageTestDecision, string>> = {
  keep: "Keep the change",
  revert: "Undo the change",
  retest: "Test again",
};

import { LIMITS } from "./limits.ts";

export const LANDING_DEVICES = ["mobile", "desktop", "tablet", "other"] as const;
export type LandingDevice = (typeof LANDING_DEVICES)[number];

export const ALL_SESSIONS = "session";

export const TRACKED_EVENTS = [
  "view_item",
  "add_to_cart",
  "begin_checkout",
  "purchase",
  "form_start",
  "generate_lead",
  "click_to_call",
] as const;
export type TrackedEvent = (typeof TRACKED_EVENTS)[number];

export const LANDING_EVENTS = [ALL_SESSIONS, ...TRACKED_EVENTS] as const;
export type LandingEvent = (typeof LANDING_EVENTS)[number];

export const OTHER_PAGES = "(other)";
export const PAGE_NOT_SET = "(not set)";

export const CONVERSION_EVENTS = [
  "purchase",
  "generate_lead",
  "click_to_call",
] as const satisfies readonly TrackedEvent[];
export type ConversionEvent = (typeof CONVERSION_EVENTS)[number];

export type FunnelStep = { readonly event: LandingEvent; readonly label: string };

export type ConversionGoal = {
  readonly event: ConversionEvent;
  readonly noun: string;
  readonly outcome: string;
  readonly steps: readonly FunnelStep[];
};

export const STORE_GOAL: ConversionGoal = {
  event: "purchase",
  noun: "purchase",
  outcome: "a purchase",
  steps: [
    { event: "session", label: "Visited the site" },
    { event: "view_item", label: "Viewed a product" },
    { event: "add_to_cart", label: "Added to cart" },
    { event: "begin_checkout", label: "Started checkout" },
    { event: "purchase", label: "Purchased" },
  ],
};

export const LEAD_GOAL: ConversionGoal = {
  event: "generate_lead",
  noun: "enquiry",
  outcome: "an enquiry",
  steps: [
    { event: "session", label: "Visited the site" },
    { event: "form_start", label: "Started a form" },
    { event: "generate_lead", label: "Sent an enquiry" },
  ],
};

const utf8 = new TextEncoder();

export function landingPath(value: string): string {
  const path = (value.split(/[?#]/, 1)[0] ?? "").trim();
  if (path === "") return PAGE_NOT_SET;
  if (utf8.encode(path).byteLength > LIMITS.landingPathBytes) return OTHER_PAGES;
  return path.startsWith("/") ? path.replace(/(?<!\/)\/+$/, "") || "/" : path;
}

export const LANDING_CONVERSION_QUERY = "landing_page_conversion";
export const LANDING_VISITS_QUERY = "landing_page_visits";
export const LANDING_CONVERSIONS_QUERY = "landing_page_conversions";
export const TOO_FEW_VISITS = "too_few_visits";
export const PAGE_CHECK_EVIDENCE = "page check";

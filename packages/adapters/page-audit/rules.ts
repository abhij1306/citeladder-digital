import {
  FINDING_AREAS,
  type BusinessModel,
  type FindingArea,
  type PageAuditResult,
  type PageFinding,
} from "@citeladder/core";
import { pageFacts, quote, type FormField, type PageFacts } from "./facts.ts";
import type { FetchedPage } from "./fetch.ts";

const RESPONSE_SLOW_MS = 800;
const RESPONSE_POOR_MS = 1_800;
const HTML_HEAVY_BYTES = 500_000;
const BLOCKING_SCRIPTS = 3;
const IMAGES_WORTH_LAZY = 8;
const LONG_FORM_FIELDS = 5;
const SCRIPT_DRAWN_CHARS = 200;
const NAMES_SHOWN = 3;
const NAME_CHARS = 80;

const VAGUE_WORDS = /^(welcome|home|home ?page|hello|about|about us|untitled|new page|landing page|page title)$/i;
const VAGUE_PHRASE = /^(welcome to .{1,60}|our (products|services|company))$/i;
const isVagueHeadline = (headline: string) => {
  const words = headline.replace(/[.!]$/, "");
  return VAGUE_WORDS.test(words) || VAGUE_PHRASE.test(words);
};
const VAGUE_BUTTON = /^(submit|send|click here|go|ok|next|enter)[.!]?$/i;
const PRICE = /(₹|\brs\.?|\binr)\s?\d|\d\s?(₹|\binr\b)/i;
const BUY = /\b(add to (cart|bag|basket)|buy( it)? now|order now|shop now|checkout|pre-?order|notify me)\b/i;
const CONTACT_ACTION =
  /\b(book|call|enquire|enquiry|inquire|contact|quote|demo|consult\w*|callback|call back|apply|register|get started|sign up|schedule|whatsapp|request|download)\b/i;
const REVIEWS = /\b(reviews?|ratings?|testimonials?|rated \d|customers? (say|love|trust))\b/i;
const RETURNS = /\b(returns?|refunds?|exchanges?|replacement|money.?back)\b/i;
const DELIVERY = /\b(deliver(y|ed|s)|shipping|ships|dispatch(ed)?|pincode)\b/i;
const PRIVACY = /\bprivacy\b/i;
const CONTACT_LINK = /^(tel:|mailto:|https?:\/\/(wa\.me|api\.whatsapp\.com)\/)/i;
const PHONE_TEXT = /(?<!\d)(\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/;
const PHONE_FIELD = /phone|mobile|whats ?app|contact.?(no|num)/i;
const EMAIL_FIELD = /e-?mail/i;
const PERSON_FIELD = /name|e-?mail|phone|mobile/i;

type Context = {
  readonly page: FetchedPage;
  readonly facts: PageFacts;
  readonly lead: boolean;
  readonly fields: readonly FormField[];
  readonly longestForm: number;
};
type Rule = (context: Context) => PageFinding | null;

const kilobytes = (bytes: number) => `${Math.round(bytes / 1_000).toLocaleString("en-IN")} KB`;
const inform = (value: string) => `"${quote(value)}"`;
const informSome = (values: readonly string[]) => {
  const shown = values.slice(0, NAMES_SHOWN).map((value) => `"${quote(value, NAME_CHARS)}"`);
  const rest = values.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} and ${rest} more` : shown.join(", ");
};
const hasContactLink = (facts: PageFacts) => facts.links.some((link) => CONTACT_LINK.test(link.href));

const messageRules: readonly Rule[] = [
  ({ facts }) =>
    facts.headline === null
      ? {
          key: "no_headline",
          area: "message",
          severity: "high",
          problem: "The page has no main headline.",
          evidence:
            facts.title === null
              ? "No visible main heading (h1) and no page title were found."
              : `No visible main heading (h1) was found. The page title is ${inform(facts.title)}.`,
          fix: "Add one headline that says what is offered and who it is for, in the words of the ad that leads here.",
        }
      : null,
  ({ facts }) =>
    facts.headline !== null && isVagueHeadline(facts.headline)
      ? {
          key: "vague_headline",
          area: "message",
          severity: "medium",
          problem: "The headline does not say what is offered.",
          evidence: `The headline is ${inform(facts.headline)}.`,
          fix: "Name the product or service and its main benefit in the headline.",
        }
      : null,
  ({ facts, lead }) =>
    !lead && facts.productPage && !PRICE.test(facts.text)
      ? {
          key: "no_price",
          area: "message",
          severity: "high",
          problem: "The product page shows no price.",
          evidence: "The page is marked as a product, and its text has no amount in rupees.",
          fix: "Show the price next to the product name, and the old price if there is a discount.",
        }
      : null,
  ({ facts, lead, fields }) => {
    const labels = [...facts.buttons, ...facts.links.map((link) => link.text)];
    const action = lead ? CONTACT_ACTION : BUY;
    if (labels.some((label) => action.test(label))) return null;
    if (lead && (fields.length > 0 || hasContactLink(facts))) return null;
    if (!lead && !facts.productPage) return null;
    const seen = informSome(facts.buttons);
    return {
      key: "no_action",
      area: "message",
      severity: "high",
      problem: lead ? "The page gives no way to enquire." : "The product page has no clear button to buy.",
      evidence: seen === "" ? "No buttons were found." : `The buttons found say ${seen}.`,
      fix: lead
        ? "Add a short form or a call or WhatsApp button near the top, and repeat it at the end."
        : 'Add one main button such as "Add to cart" near the price.',
    };
  },
];

const trustRules: readonly Rule[] = [
  ({ page }) =>
    page.finalUrl.startsWith("http:")
      ? {
          key: "not_secure",
          area: "trust",
          severity: "high",
          problem: "The page opens without a secure connection.",
          evidence: "The address stays on http. Browsers mark such pages as not secure.",
          fix: "Turn on https for the site and forward every http address to it.",
        }
      : null,
  ({ facts }) =>
    facts.structuredReviews || REVIEWS.test(facts.text)
      ? null
      : {
          key: "no_reviews",
          area: "trust",
          severity: "medium",
          problem: "The page shows no reviews or ratings.",
          evidence: "No review, rating or testimonial was found in the page text or its product data.",
          fix: "Show real customer reviews near the price or the form.",
        },
  ({ facts, lead }) =>
    lead || !facts.productPage || RETURNS.test(facts.text)
      ? null
      : {
          key: "no_returns",
          area: "trust",
          severity: "medium",
          problem: "The page does not say what happens if the buyer wants to return the product.",
          evidence: "The words return, refund, exchange and replacement do not appear on the page.",
          fix: "State the return window in one line near the buy button and link to the policy.",
        },
  ({ facts, lead }) =>
    lead || !facts.productPage || DELIVERY.test(facts.text)
      ? null
      : {
          key: "no_delivery",
          area: "trust",
          severity: "medium",
          problem: "The page says nothing about delivery.",
          evidence: "The words delivery, shipping, dispatch and pincode do not appear on the page.",
          fix: "Show the delivery time and cost near the price.",
        },
  ({ facts }) =>
    hasContactLink(facts) || facts.links.some((link) => /contact/i.test(`${link.text} ${link.href}`))
      ? null
      : {
          key: "no_contact",
          area: "trust",
          severity: "medium",
          problem: "The page has no way to reach the business.",
          evidence: "No phone, email, WhatsApp or contact page link was found.",
          fix: "Add a phone or WhatsApp link and a contact page link in the header or footer.",
        },
  ({ facts, fields }) =>
    fields.some((field) => PERSON_FIELD.test(field.name)) &&
    !PRIVACY.test(facts.text) &&
    !facts.links.some((link) => PRIVACY.test(link.href))
      ? {
          key: "no_privacy",
          area: "trust",
          severity: "medium",
          problem: "The form asks for personal details without a privacy note.",
          evidence: "The form asks for a name, email or phone, and the page never mentions privacy.",
          fix: "Say in one line how the details are used and link to the privacy policy.",
        }
      : null,
];

const speedRules: readonly Rule[] = [
  ({ page }) =>
    page.responseMs > RESPONSE_SLOW_MS
      ? {
          key: "slow_response",
          area: "speed",
          severity: page.responseMs > RESPONSE_POOR_MS ? "high" : "medium",
          problem: "The server is slow to answer.",
          evidence: `One request from our server waited ${page.responseMs.toLocaleString("en-IN")} ms for the first byte. Google calls up to 800 ms good.`,
          fix: "Turn on page caching or a content delivery network, and check slow apps or plugins.",
        }
      : null,
  ({ page }) =>
    page.htmlBytes > HTML_HEAVY_BYTES
      ? {
          key: "heavy_page",
          area: "speed",
          severity: "medium",
          problem: "The page itself is very large before any image loads.",
          evidence: `The page code is ${kilobytes(page.htmlBytes)}.`,
          fix: "Remove code from unused apps and load long sections only when they are opened.",
        }
      : null,
  ({ facts }) =>
    facts.blockingScripts.length > BLOCKING_SCRIPTS
      ? {
          key: "blocking_scripts",
          area: "speed",
          severity: "medium",
          problem: "Scripts hold up the first view of the page.",
          evidence: `${facts.blockingScripts.length} scripts in the page head load before anything shows, starting with ${inform(facts.blockingScripts[0] ?? "")}.`,
          fix: "Add defer or async to these scripts, and remove the ones nobody uses.",
        }
      : null,
  ({ facts }) =>
    facts.images.total > IMAGES_WORTH_LAZY && facts.images.lazy === 0
      ? {
          key: "images_all_at_once",
          area: "speed",
          severity: "medium",
          problem: "Every image loads at once.",
          evidence: `None of the ${facts.images.total} images is set to load only when needed.`,
          fix: 'Set loading="lazy" on images below the first screen.',
        }
      : null,
];

const mobileRules: readonly Rule[] = [
  ({ facts }) =>
    facts.viewport === null || !/width\s*=\s*device-width/i.test(facts.viewport)
      ? {
          key: "no_mobile_layout",
          area: "mobile",
          severity: "high",
          problem: "The page is not set up for phone screens.",
          evidence:
            facts.viewport === null
              ? "The page has no viewport setting, so phones show the desktop page shrunk."
              : `The viewport setting is ${inform(facts.viewport)}.`,
          fix: 'Add the viewport setting "width=device-width, initial-scale=1" and check the page on a phone.',
        }
      : null,
  ({ facts }) =>
    facts.viewport !== null && /user-scalable\s*=\s*(no|0)|maximum-scale\s*=\s*1(\.0+)?(?![.\d])/i.test(facts.viewport)
      ? {
          key: "zoom_blocked",
          area: "mobile",
          severity: "low",
          problem: "Visitors cannot zoom in on a phone.",
          evidence: `The viewport setting is ${inform(facts.viewport)}.`,
          fix: "Remove the zoom limit from the viewport setting.",
        }
      : null,
  ({ facts }) =>
    facts.images.total > 0 && facts.images.unsized * 2 > facts.images.total
      ? {
          key: "layout_jumps",
          area: "mobile",
          severity: "low",
          problem: "The page can jump while images load, which causes wrong taps.",
          evidence: `${facts.images.unsized} of ${facts.images.total} images have no width and height set.`,
          fix: "Set width and height on every image so its space is kept. Skip this if the styles already reserve it.",
        }
      : null,
  ({ facts, lead }) =>
    PHONE_TEXT.test(facts.text) && !facts.links.some((link) => /^tel:/i.test(link.href))
      ? {
          key: "phone_not_tappable",
          area: "mobile",
          severity: lead ? "high" : "low",
          problem: "The phone number cannot be tapped to call.",
          evidence: "A phone number is shown as plain text and the page has no tap-to-call link.",
          fix: "Make the number a tel: link, and send a click_to_call event to GA4 so calls are counted.",
        }
      : null,
];

const formRules: readonly Rule[] = [
  ({ longestForm }) =>
    longestForm > LONG_FORM_FIELDS
      ? {
          key: "long_form",
          area: "forms",
          severity: "medium",
          problem: "The form asks for a lot before the visitor gets anything.",
          evidence: `The longest form has ${longestForm} fields.`,
          fix: "Ask only for what the first call needs, such as name and phone. Ask the rest later.",
        }
      : null,
  ({ fields }) => {
    const wrong = fields.filter(
      (field) => field.type === "text" && (PHONE_FIELD.test(field.name) || EMAIL_FIELD.test(field.name)),
    );
    return wrong.length === 0
      ? null
      : {
          key: "wrong_keyboard",
          area: "forms",
          severity: "medium",
          problem: "Phones show the wrong keyboard for some fields.",
          evidence: `Plain text fields are used for ${informSome(wrong.map((field) => field.name))}.`,
          fix: "Use the tel type for phone numbers and the email type for email addresses.",
        };
  },
  ({ fields }) => {
    const unlabelled = fields.filter((field) => !field.labelled);
    return unlabelled.length === 0
      ? null
      : {
          key: "unlabelled_fields",
          area: "forms",
          severity: "low",
          problem: "Some form fields have no label.",
          evidence: `${unlabelled.length} of ${fields.length} fields have no label. Hint text disappears once typing starts.`,
          fix: "Give every field a visible label.",
        };
  },
  ({ fields }) => {
    const manual = fields.filter((field) => PERSON_FIELD.test(field.name) && field.autocomplete === null);
    return manual.length < 2
      ? null
      : {
          key: "no_autofill",
          area: "forms",
          severity: "low",
          problem: "The browser is not told how to fill the form.",
          evidence: `${manual.length} fields for a name, email or phone have no autocomplete setting.`,
          fix: "Set autocomplete to name, email and tel on these fields.",
        };
  },
  ({ facts }) => {
    const vague = facts.forms.find((form) => form.button !== null && VAGUE_BUTTON.test(form.button));
    return vague?.button === undefined || vague.button === null
      ? null
      : {
          key: "vague_button",
          area: "forms",
          severity: "low",
          problem: "The form button does not say what happens next.",
          evidence: `The button says ${inform(vague.button)}.`,
          fix: 'Say what the visitor gets, such as "Get a call back today".',
        };
  },
];

const RULES: Readonly<Record<FindingArea, readonly Rule[]>> = {
  message: messageRules,
  trust: trustRules,
  speed: speedRules,
  mobile: mobileRules,
  forms: formRules,
};

const SEVERITY_ORDER = { high: 0, medium: 1, low: 2 } as const;
const SCRIPT_DRAWN =
  "The page is drawn by scripts in the browser, so its text could not be read. Check this part by hand.";

function skipped(facts: PageFacts): ReadonlyMap<FindingArea, string> {
  const drawn = facts.text.length < SCRIPT_DRAWN_CHARS && facts.scripts > 0;
  if (drawn) {
    return new Map([
      ["message", SCRIPT_DRAWN],
      ["trust", SCRIPT_DRAWN],
      ["forms", SCRIPT_DRAWN],
    ]);
  }
  return facts.forms.length === 0 ? new Map([["forms", "The page shows no form."]]) : new Map();
}

export function auditPage(page: FetchedPage, businessModel: BusinessModel): PageAuditResult {
  const facts = pageFacts(page.html);
  const context: Context = {
    page,
    facts,
    lead: businessModel === "lead_gen",
    fields: facts.forms.flatMap((form) => form.fields),
    longestForm: facts.forms.reduce((most, form) => Math.max(most, form.fields.length), 0),
  };
  const skip = skipped(facts);
  const findings = FINDING_AREAS.filter((area) => !skip.has(area)).flatMap((area) =>
    RULES[area].flatMap((rule) => rule(context) ?? []),
  );
  return {
    report: {
      finalUrl: page.finalUrl,
      businessModel,
      title: facts.title === null ? null : quote(facts.title),
      responseMs: page.responseMs,
      htmlBytes: page.htmlBytes,
      notChecked: [...skip].map(([area, reason]) => ({ area, reason })),
    },
    findings: findings.toSorted((left, right) => SEVERITY_ORDER[left.severity] - SEVERITY_ORDER[right.severity]),
  };
}

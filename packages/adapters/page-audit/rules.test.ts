import { LIMITS, pageFindingSchema, pageReportSchema, type BusinessModel } from "@citeladder/core";
import { describe, expect, it } from "vitest";
import type { FetchedPage } from "./fetch.ts";
import { auditPage } from "./rules.ts";

function page(html: string, extra: Partial<FetchedPage> = {}): FetchedPage {
  return { finalUrl: "https://shop.example/p", html, htmlBytes: html.length, responseMs: 200, ...extra };
}

function keys(html: string, model: BusinessModel = "ecommerce", extra: Partial<FetchedPage> = {}) {
  const { findings, report } = auditPage(page(html, extra), model);
  pageReportSchema.parse(report);
  for (const finding of findings) pageFindingSchema.parse(finding);
  return findings.map((finding) => finding.key);
}

const VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1">';
const GOOD_PRODUCT = `<html><head><title>Quilt</title>${VIEWPORT}<meta property="og:type" content="product"></head><body>
  <h1>Reversible cotton quilt for a double bed</h1><p>₹2,499</p><button>Add to cart</button>
  <p>Rated 4.6 in 212 reviews. Free delivery in 4 days. 7 day returns.</p><a href="/pages/contact">Contact us</a></body></html>`;
const GOOD_LEAD = `<html><head><title>Interiors</title>${VIEWPORT}</head><body>
  <h1>Modular kitchens in Pune, installed in 30 days</h1><p>Customers love us: read 80 reviews.</p>
  <a href="tel:+919800000000">Call 98000 00000</a>
  <form><label>Name<input name="name" autocomplete="name"></label>
  <label>Phone<input name="phone" type="tel" autocomplete="tel"></label><button>Get a free quote</button></form>
  <a href="/privacy">Privacy policy</a></body></html>`;

describe("auditPage", () => {
  it("finds nothing wrong with a complete product page or lead page", () => {
    expect(keys(GOOD_PRODUCT)).toEqual([]);
    expect(keys(GOOD_LEAD, "lead_gen")).toEqual([]);
  });

  it("names what a bare product page is missing, worst first", () => {
    const { findings } = auditPage(
      page('<head><meta property="og:type" content="product"></head><h1>Welcome</h1><p>Quilts</p>', {
        finalUrl: "http://shop.example/p",
      }),
      "ecommerce",
    );
    expect(findings.map((finding) => finding.key).toSorted()).toEqual(
      [
        "no_action",
        "no_contact",
        "no_delivery",
        "no_mobile_layout",
        "no_price",
        "no_returns",
        "no_reviews",
        "not_secure",
        "vague_headline",
      ].toSorted(),
    );
    const order = findings.map((finding) => ["high", "medium", "low"].indexOf(finding.severity));
    expect(order).toEqual(order.toSorted());
  });

  it("does not ask a home page or a lead page for a price, returns or a cart", () => {
    const home = `<head>${VIEWPORT}</head><h1>Handmade cotton bedding</h1><p>212 reviews</p><a href="/contact">Contact</a>`;
    expect(keys(home)).toEqual([]);
    expect(keys(home, "lead_gen")).toEqual([]);
    expect(keys(home.replace("/contact", "/about").replace("Contact", "About"), "lead_gen")).toContain("no_action");
  });

  it("explains form problems with the fields it saw", () => {
    const inputs = ["full_name", "email", "phone", "city", "budget", "message"]
      .map((name) => `<input name="${name}" placeholder="${name}">`)
      .join("");
    const { findings } = auditPage(
      page(`${GOOD_LEAD.replace(/<form>.*<\/form>/s, `<form>${inputs}<button>Submit</button></form>`)}`),
      "lead_gen",
    );
    const evidence = Object.fromEntries(findings.map((finding) => [finding.key, finding.evidence]));
    expect(evidence).toEqual({
      long_form: "The longest form has 6 fields.",
      wrong_keyboard: 'Plain text fields are used for "email", "phone".',
      unlabelled_fields: "6 of 6 fields have no label. Hint text disappears once typing starts.",
      no_autofill: "3 fields for a name, email or phone have no autocomplete setting.",
      vague_button: 'The button says "Submit".',
    });
  });

  it("keeps evidence short when a page has many long names", () => {
    const long = "phone ".repeat(60);
    const fields = `<label><input name="${long}"></label>`.repeat(5);
    const buttons = `<button>${long}</button>`.repeat(5);
    const { findings } = auditPage(page(`<h1>Quilt</h1><form>${fields}</form>`), "lead_gen");
    const product = auditPage(page(`<meta property="og:type" content="product"><h1>Quilt</h1>${buttons}`), "ecommerce");
    const seen = [...findings, ...product.findings].map((finding) => pageFindingSchema.parse(finding));
    expect(seen.find((finding) => finding.key === "wrong_keyboard")?.evidence).toMatch(/ and 2 more\.$/);
    expect(seen.find((finding) => finding.key === "no_action")?.evidence).toMatch(/ and 2 more\.$/);
  });

  it("skips a hidden headline, button and form", () => {
    const html =
      '<h1 hidden>Welcome</h1><div style="display: none"><button>Submit</button><form><input name="a"></form></div>';
    const { findings, report } = auditPage(page(`${html}<h1>Cotton quilt</h1>`), "lead_gen");
    expect(findings.map((finding) => finding.key)).not.toContain("vague_headline");
    expect(report.notChecked).toEqual([{ area: "forms", reason: "The page shows no form." }]);
  });

  it("still counts text behind a closed section as said", () => {
    const product = '<meta property="og:type" content="product"><h1>Quilt</h1>';
    expect(keys(`${product}<div hidden>Returns within 7 days</div>`)).not.toContain("no_returns");
  });

  it("checks the fields of every form", () => {
    const good = '<form><label><input name="a"></label><label><input name="b"></label></form>';
    const found = keys(`<h1>Quilt</h1>${good}<form><input name="email"></form>`);
    expect(found).toEqual(expect.arrayContaining(["wrong_keyboard", "unlabelled_fields"]));
  });

  it("reads deeply nested buttons around a long text once", () => {
    const depth = LIMITS.pageAuditDepth - 10;
    const text = "long text ".repeat(200_000);
    const html = `${'<div role="button">'.repeat(depth)}${text}${"</div>".repeat(depth)}`;
    const began = performance.now();
    auditPage(page(`<h1>Quilt</h1>${html}`), "ecommerce");
    expect(performance.now() - began).toBeLessThan(3_000);
  });

  it("does not count an empty aria label as a label", () => {
    expect(
      keys('<h1>Quilt</h1><form><input name="a" aria-label=""><input name="b" aria-labelledby=" "></form>'),
    ).toContain("unlabelled_fields");
  });

  it("ignores search boxes and hidden fields", () => {
    const search = '<form><input type="search" name="q"></form><form><input type="hidden" name="phone"></form>';
    const { report } = auditPage(page(GOOD_PRODUCT.replace("</body>", `${search}</body>`)), "ecommerce");
    expect(report.notChecked).toEqual([{ area: "forms", reason: "The page shows no form." }]);
  });

  it("says it could not read a page drawn by scripts instead of listing false problems", () => {
    const { report, findings } = auditPage(
      page(`<head>${VIEWPORT}</head><div id="root"></div><script src="/app.js"></script>`),
      "ecommerce",
    );
    expect(report.notChecked.map((entry) => entry.area)).toEqual(["message", "trust", "forms"]);
    expect(findings).toEqual([]);
  });

  it("measures speed signals against stated limits", () => {
    const scripts = [1, 2, 3, 4].map((n) => `<script src="/s${n}.js"></script>`).join("");
    const images = '<img src="/i.jpg">'.repeat(9);
    const html = GOOD_PRODUCT.replace("</head>", `${scripts}<script src="/ok.js" defer></script></head>`).replace(
      "</body>",
      `${images}</body>`,
    );
    const { findings } = auditPage(page(html, { responseMs: 2_100, htmlBytes: 640_000 }), "ecommerce");
    expect(findings.map((finding) => [finding.key, finding.severity])).toEqual([
      ["slow_response", "high"],
      ["heavy_page", "medium"],
      ["blocking_scripts", "medium"],
      ["images_all_at_once", "medium"],
      ["layout_jumps", "low"],
    ]);
    expect(findings[0]?.evidence).toContain("2,100 ms");
    expect(keys(GOOD_PRODUCT, "ecommerce", { responseMs: 800, htmlBytes: 500_000 })).toEqual([]);
  });

  it("never repeats a phone number it found", () => {
    const html = GOOD_LEAD.replace(/<a href="tel:.*?<\/a>/, "<p>Call 98111 22334</p>");
    const { findings } = auditPage(page(html), "lead_gen");
    expect(findings.map((finding) => finding.key)).toContain("phone_not_tappable");
    expect(JSON.stringify(findings)).not.toMatch(/98111/);
  });

  it("cuts and cleans quotes from the page", () => {
    const { report } = auditPage(page(`<title>${"a\u202e\u0007 ".repeat(400)}</title><h1>x</h1>`), "ecommerce");
    expect(report.title?.length).toBeLessThanOrEqual(LIMITS.pageQuoteChars);
    expect(report.title).not.toMatch(/\p{Cc}|\p{Cf}/u);
  });

  it.each([
    ["deep nesting", "<div>".repeat(200_000)],
    ["many links", "<a href=/x>9 </a>".repeat(100_000)],
    ["many fields", `<form>${"<input id=a><label for=a></label>".repeat(60_000)}`],
    ["digits", "9 ".repeat(1_000_000)],
  ])("stays quick on hostile markup: %s", (_, html) => {
    const started = performance.now();
    try {
      auditPage(page(html), "lead_gen");
    } catch (error) {
      expect(error).toMatchObject({ name: "PageRefusedError" });
    }
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

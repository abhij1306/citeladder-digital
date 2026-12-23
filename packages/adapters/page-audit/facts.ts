import { LIMITS } from "@citeladder/core";
import { DomHandler, hasChildren, isTag, isText, type AnyNode, type Element } from "domhandler";
import { Parser } from "htmlparser2";
import { PageRefusedError } from "./fetch.ts";

export type FormField = {
  readonly name: string;
  readonly type: string;
  readonly labelled: boolean;
  readonly autocomplete: string | null;
};

export type PageForm = { readonly fields: readonly FormField[]; readonly button: string | null };

export type PageFacts = {
  readonly title: string | null;
  readonly headline: string | null;
  readonly text: string;
  readonly buttons: readonly string[];
  readonly links: readonly { readonly href: string; readonly text: string }[];
  readonly forms: readonly PageForm[];
  readonly viewport: string | null;
  readonly blockingScripts: readonly string[];
  readonly scripts: number;
  readonly images: { readonly total: number; readonly lazy: number; readonly unsized: number };
  readonly structuredReviews: boolean;
  readonly productPage: boolean;
};

const UNSEEN: ReadonlySet<string> = new Set(["script", "style", "noscript", "template", "svg", "head", "title"]);
const JOINED: ReadonlySet<string> = new Set(["b", "strong", "em", "i", "span", "sup", "sub", "small", "u", "bdi"]);
const FIELDS: ReadonlySet<string> = new Set(["input", "select", "textarea"]);
const NOT_TYPED: ReadonlySet<string> = new Set(["hidden", "submit", "button", "image", "reset"]);
const SEARCH_NAMES = /^(q|s|search|query)$/i;

class ShallowHandler extends DomHandler {
  override onopentag(name: string, attributes: Record<string, string>): void {
    if (this.tagStack.length > LIMITS.pageAuditDepth) throw new PageRefusedError("type");
    super.onopentag(name, attributes);
  }
}

function cleanText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function orNull(value: string | undefined): string | null {
  const clean = cleanText(value ?? "");
  return clean === "" ? null : clean;
}

export function quote(value: string): string {
  const clean = cleanText(value.replace(/[\p{Cc}\p{Cf}]/gu, " "));
  return clean.length > LIMITS.pageQuoteChars ? `${clean.slice(0, LIMITS.pageQuoteChars - 1)}…` : clean;
}

function textOf(node: AnyNode): string {
  if (isText(node)) return node.data;
  if (!hasChildren(node) || (isTag(node) && UNSEEN.has(node.name))) return "";
  const text = node.children.map(textOf).join("");
  return isTag(node) && !JOINED.has(node.name) ? ` ${text} ` : text;
}

const seenText = (node: AnyNode) => cleanText(textOf(node));

function rawText(node: Element): string {
  return node.children.map((child) => (isText(child) ? child.data : "")).join("");
}

function elementsOf(root: AnyNode): readonly Element[] {
  const found: Element[] = [];
  const visit = (node: AnyNode): void => {
    if (isTag(node)) found.push(node);
    if (hasChildren(node)) for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

function within(node: Element, name: string): boolean {
  let parent = node.parent;
  while (parent !== null) {
    if (isTag(parent) && parent.name === name) return true;
    parent = parent.parent;
  }
  return false;
}

const inputType = (node: Element) => (node.attribs["type"] ?? "text").toLowerCase();

function isSubmit(node: Element): boolean {
  if (node.name === "button") return !["button", "reset"].includes(node.attribs["type"]?.toLowerCase() ?? "submit");
  return node.name === "input" && inputType(node) === "submit";
}

function looksLikeButton(node: Element): boolean {
  if (node.name === "button" || isSubmit(node) || node.attribs["role"] === "button") return true;
  return node.name === "a" && /btn|button/i.test(node.attribs["class"] ?? "");
}

function buttonText(node: Element): string {
  return seenText(node) || cleanText(node.attribs["value"] ?? node.attribs["aria-label"] ?? "");
}

function fieldOf(node: Element, labels: ReadonlySet<string>): FormField {
  const { id, name } = node.attribs;
  return {
    name: name ?? id ?? "",
    type: node.name === "input" ? inputType(node) : node.name,
    labelled:
      node.attribs["aria-label"] !== undefined ||
      node.attribs["aria-labelledby"] !== undefined ||
      (id !== undefined && labels.has(id)) ||
      within(node, "label"),
    autocomplete: orNull(node.attribs["autocomplete"]),
  };
}

function formOf(form: Element, labels: ReadonlySet<string>): readonly PageForm[] {
  const inside = elementsOf(form);
  const fields = inside
    .filter((node) => FIELDS.has(node.name))
    .map((node) => fieldOf(node, labels))
    .filter((field) => !NOT_TYPED.has(field.type));
  const search =
    fields.length === 1 && fields.some((field) => field.type === "search" || SEARCH_NAMES.test(field.name));
  if (fields.length === 0 || search) return [];
  const button = inside.find(isSubmit);
  return [{ fields, button: button === undefined ? null : orNull(buttonText(button)) }];
}

function holdsUpPage(node: Element): boolean {
  const { src, async, defer, type } = node.attribs;
  return src !== undefined && async === undefined && defer === undefined && type !== "module" && within(node, "head");
}

export function pageFacts(html: string): PageFacts {
  const handler = new ShallowHandler();
  new Parser(handler).end(html);
  const elements = elementsOf(handler.root);
  const named = new Map<string, Element[]>();
  for (const node of elements) {
    const known = named.get(node.name);
    if (known === undefined) named.set(node.name, [node]);
    else known.push(node);
  }
  const all = (name: string): readonly Element[] => named.get(name) ?? [];
  const meta = (key: "name" | "property", value: string) =>
    all("meta").find((node) => node.attribs[key]?.toLowerCase() === value)?.attribs["content"];
  const scripts = all("script");
  const structured = scripts
    .filter((node) => node.attribs["type"] === "application/ld+json")
    .map(rawText)
    .join("\n");
  const labels = new Set(all("label").map((node) => node.attribs["for"] ?? ""));
  const title = all("title").find((node) => !within(node, "svg"));
  const [headline] = all("h1");
  const images = all("img");
  return {
    title: title === undefined ? null : orNull(rawText(title)),
    headline: headline === undefined ? null : orNull(seenText(headline)),
    text: seenText(handler.root),
    buttons: elements
      .filter(looksLikeButton)
      .map(buttonText)
      .filter((text) => text !== ""),
    links: all("a")
      .filter((node) => node.attribs["href"] !== undefined)
      .map((node) => ({ href: (node.attribs["href"] ?? "").trim(), text: seenText(node) })),
    forms: all("form").flatMap((form) => formOf(form, labels)),
    viewport: orNull(meta("name", "viewport")),
    blockingScripts: scripts.filter(holdsUpPage).map((node) => node.attribs["src"] ?? ""),
    scripts: scripts.filter((node) => node.attribs["src"] !== undefined).length,
    images: {
      total: images.length,
      lazy: images.filter((node) => node.attribs["loading"] === "lazy").length,
      unsized: images.filter((node) => node.attribs["width"] === undefined || node.attribs["height"] === undefined)
        .length,
    },
    structuredReviews: /"aggregateRating"/.test(structured),
    productPage:
      /product/i.test(meta("property", "og:type") ?? "") || /"@type"\s*:\s*(\[\s*)?"Product"/.test(structured),
  };
}

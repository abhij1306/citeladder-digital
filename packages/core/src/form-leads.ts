import type { AdPlatform } from "./domain.ts";

export const LEAD_FORM_NAMES: Readonly<Record<AdPlatform, string>> = {
  meta: "Meta lead form",
  google: "Google lead form",
};

export type FormContact = {
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string | null;
  readonly phone: string | null;
};

export type FormLead = {
  readonly platform: AdPlatform;
  readonly id: string;
  readonly createdAt: Date;
  readonly campaignId: string | null;
  readonly contact: FormContact;
};

const EMAIL = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;
const INDIAN_MOBILE = /^0?([6-9]\d{9})$/;
const MIN_PHONE_DIGITS = 8;

const firstOf = (answers: ReadonlyMap<string, string>, names: readonly string[]) =>
  names.map((name) => answers.get(name)?.trim() ?? "").find((value) => value !== "") ?? "";

export function fullPhone(text: string): string | null {
  const digits = text.replaceAll(/\D/g, "");
  const national = INDIAN_MOBILE.exec(digits)?.[1];
  if (national !== undefined && !text.startsWith("+")) return `+91${national}`;
  return digits.length < MIN_PHONE_DIGITS ? null : `+${digits}`;
}

export function formContact(fields: readonly (readonly [string, string])[]): FormContact {
  const answers = new Map(fields.map(([name, value]) => [name.toLowerCase(), value]));
  const [given = "", ...family] = firstOf(answers, ["full_name"]).split(/\s+/);
  const email = firstOf(answers, ["email", "work_email"]).toLowerCase();
  const first = firstOf(answers, ["first_name"]);
  return {
    firstName: first === "" ? given : first,
    lastName: firstOf(answers, ["last_name"]) || family.join(" "),
    email: EMAIL.test(email) ? email : null,
    phone: fullPhone(firstOf(answers, ["phone_number", "phone", "work_phone_number", "work_phone"])),
  };
}

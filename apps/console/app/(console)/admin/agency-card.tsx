"use client";

import { agencyChangeSchema, LIMITS } from "@citeladder/core";
import { Button, Card, CardHeader, Choice, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { failureText, sendJson } from "@/lib/send-json";

export type AgencyView = { readonly name: string; readonly contact: string; readonly logo: string | null };

const INVALID: Readonly<Record<string, string>> = {
  name: `Enter a name of up to ${LIMITS.clientNameChars} characters in English or Hindi.`,
  contact: `Use up to ${LIMITS.agencyContactChars} characters in English or Hindi.`,
  logo: `Choose a PNG or JPEG of up to ${LIMITS.agencyLogoBytes / 1000} KB.`,
};

const BASE64_COMMA = ",";

async function base64Of(file: File): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : "");
    reader.onerror = () => reject(new Error("The file could not be read."));
    reader.readAsDataURL(file);
  });
  return url.slice(url.indexOf(BASE64_COMMA) + 1);
}

async function logoChange(data: FormData): Promise<unknown> {
  const file = data.get("logo");
  if (file instanceof File && file.size > 0) {
    return file.size > LIMITS.agencyLogoBytes ? { kind: "refused" } : { kind: "set", base64: await base64Of(file) };
  }
  return { kind: data.get("keep") === "remove" ? "remove" : "keep" };
}

function CurrentLogo({ logo }: Readonly<{ logo: string }>) {
  return (
    <fieldset className="m-0 flex min-w-0 flex-wrap items-center gap-4 border-0 p-0">
      <Text as="legend" variant="label" className="mb-1 p-0">
        Current logo
      </Text>
      <span className="inline-flex rounded-md border bg-white p-3">
        <img src={logo} alt="Current logo" className="h-8 max-w-48 object-contain" />
      </span>
      <Choice name="keep" value="keep" label="Keep this logo" defaultChecked />
      <Choice name="keep" value="remove" label="Remove it" />
    </fieldset>
  );
}

export function AgencyCard({ agency }: Readonly<{ agency: AgencyView }>) {
  const router = useRouter();
  const [errors, setErrors] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState(false);
  const [saves, setSaves] = useState(0);
  const [notice, setNotice] = useState<{ readonly text: string; readonly good: boolean } | undefined>();
  const errorOf = (field: string) => (errors.includes(field) ? INVALID[field] : undefined);
  const refuse = (form: HTMLFormElement, fields: readonly string[]) => {
    setErrors(fields);
    form.querySelector<HTMLElement>(fields.map((field) => `[name="${field}"]`).join(", "))?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setNotice(undefined);
    const parsed = agencyChangeSchema.safeParse({
      name: data.get("name"),
      contact: data.get("contact"),
      logo: await logoChange(data),
    });
    if (!parsed.success) {
      refuse(form, [...new Set(parsed.error.issues.map((issue) => String(issue.path[0])))]);
      return;
    }
    setErrors([]);
    setBusy(true);
    const sent = await sendJson({ url: "/api/admin/agency", method: "POST", body: parsed.data });
    setBusy(false);
    if (sent.kind === "ok") {
      setNotice({ text: "Saved. New and existing reports use it.", good: true });
      setSaves((count) => count + 1);
      const picker = form.querySelector<HTMLInputElement>('[name="logo"]');
      if (picker !== null) picker.value = "";
      router.refresh();
      return;
    }
    if (sent.kind === "rejected" && sent.fields.some((field) => field in INVALID)) refuse(form, sent.fields);
    else setNotice({ text: failureText(sent), good: false });
  };

  return (
    <Card aria-labelledby="agency-title">
      <CardHeader titleId="agency-title" title="Agency" meta="Shown on the reports clients receive" />
      <form noValidate onSubmit={submit} className="m-0 flex max-w-xl flex-col gap-4 p-4 pt-2">
        <Field
          id="agency-name"
          name="name"
          label="Name"
          defaultValue={agency.name}
          autoComplete="organization"
          error={errorOf("name")}
        />
        <Field
          id="agency-contact"
          name="contact"
          label="Contact line (optional)"
          help="At the foot of every page, such as a website, phone number or email."
          defaultValue={agency.contact}
          autoComplete="off"
          error={errorOf("contact")}
        />
        {agency.logo === null ? null : <CurrentLogo key={saves} logo={agency.logo} />}
        <Field
          id="agency-logo"
          name="logo"
          type="file"
          accept="image/png,image/jpeg"
          label={agency.logo === null ? "Logo (optional)" : "New logo (optional)"}
          help={`PNG or JPEG, up to ${LIMITS.agencyLogoBytes / 1000} KB. It is printed on white.`}
          className="py-1"
          error={errorOf("logo")}
        />
        {notice === undefined ? null : (
          <Text as="p" role={notice.good ? "status" : "alert"} className={notice.good ? "m-0" : "m-0 text-negative"}>
            {notice.text}
          </Text>
        )}
        <div className="flex justify-end">
          <Button type="submit" variant="primary" disabled={busy}>
            Save
          </Button>
        </div>
      </form>
    </Card>
  );
}

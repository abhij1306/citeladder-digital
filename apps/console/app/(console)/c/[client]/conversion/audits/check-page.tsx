"use client";

import { auditUrlSchema } from "@citeladder/core";
import { Button, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { z } from "zod";
import { failureText, postJson, requestJson } from "@/lib/send-json";

const NOT_PUBLIC = "Enter the full address of a public page, such as https://shop.example/products/quilt.";
const TOO_MANY = "This client has reached the hourly limit of page checks. Try again later.";
const SITE_REFUSED = {
  competitor: "This site belongs to one of this client's competitors, so it cannot be checked here.",
  full: "This client's site list is full. Remove a site first.",
} as const;

const startedSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("started"), auditId: z.uuid() }),
  z.object({ kind: z.literal("unknown_site"), host: z.string() }),
  z.object({ kind: z.literal("competitor") }),
  z.object({ kind: z.literal("too_many") }),
]);
const siteSchema = z.object({ result: z.enum(["added", "competitor", "full"]) });

type Ask = { readonly url: string; readonly host: string };

export function CheckPage({ clientId, url: initial = "" }: Readonly<{ clientId: string; url?: string }>) {
  const router = useRouter();
  const submitRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const [ask, setAsk] = useState<Ask | undefined>();

  const start = async (url: string) => {
    const sent = await postJson(`/api/c/${clientId}/page-audits`, { url }, startedSchema);
    if (sent.kind !== "ok") {
      setError(failureText(sent, "The page was not checked. Check your connection and try again."));
      return;
    }
    switch (sent.data.kind) {
      case "started":
        router.push(`/c/${clientId}/conversion/audits/${sent.data.auditId}`);
        return;
      case "unknown_site":
        setAsk({ url, host: sent.data.host });
        return;
      case "competitor":
        setError(SITE_REFUSED.competitor);
        return;
      case "too_many":
        setError(TOO_MANY);
        return;
      default: {
        const unreachable: never = sent.data;
        return unreachable;
      }
    }
  };

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    await work();
    flushSync(() => setBusy(false));
    if (document.activeElement === document.body) submitRef.current?.focus();
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setAsk(undefined);
    const url = auditUrlSchema.safeParse(new FormData(event.currentTarget).get("url"));
    setInvalid(!url.success);
    if (url.success) void run(() => start(url.data));
    else {
      setError(undefined);
      event.currentTarget.querySelector<HTMLElement>('[name="url"]')?.focus();
    }
  };

  const addSite = ({ url, host }: Ask) =>
    run(async () => {
      const sent = await postJson(`/api/c/${clientId}/sites`, { host }, siteSchema);
      if (sent.kind !== "ok") {
        setError(failureText(sent));
        return;
      }
      setAsk(undefined);
      if (sent.data.result === "added") await start(url);
      else setError(SITE_REFUSED[sent.data.result]);
    });

  return (
    <div className="flex flex-col gap-3">
      <form noValidate onSubmit={submit} className="m-0 flex max-w-3xl flex-col gap-2 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1">
          <Field
            id="audit-url"
            name="url"
            type="url"
            label="Page address"
            autoComplete="off"
            defaultValue={initial}
            help="Reads the public page once. Nothing on the site changes."
            error={invalid ? NOT_PUBLIC : undefined}
          />
        </div>
        <Button ref={submitRef} type="submit" variant="primary" disabled={busy} className="sm:mt-6">
          {busy ? "Checking" : "Check page"}
        </Button>
      </form>
      {error === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {error}
        </Text>
      )}
      {ask === undefined ? null : (
        <div role="alert" className="flex flex-wrap items-center gap-3">
          <Text as="p" className="m-0">
            {ask.host} is not on this client&apos;s site list yet. Is it the client&apos;s own site?
          </Text>
          <Button onClick={() => void addSite(ask)} disabled={busy}>
            Add it and check the page
          </Button>
        </div>
      )}
    </div>
  );
}

export function RemoveSite({ clientId, host }: Readonly<{ clientId: string; host: string }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>();
  const remove = async () => {
    setBusy(true);
    setError(undefined);
    const sent = await requestJson({ url: `/api/c/${clientId}/sites`, method: "DELETE", body: { host } }, z.unknown());
    setBusy(false);
    if (sent.kind === "ok") router.refresh();
    else setError(failureText(sent));
  };
  return (
    <span className="flex items-center gap-2">
      {error === undefined ? null : (
        <Text as="span" role="alert" variant="caption" className="text-negative">
          {error}
        </Text>
      )}
      <Button variant="ghost" onClick={remove} disabled={busy} aria-label={`Remove ${host}`}>
        Remove
      </Button>
    </span>
  );
}

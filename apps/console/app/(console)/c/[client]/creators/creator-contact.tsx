"use client";

import { creatorContactSchema, type CreatorContact } from "@citeladder/core";
import { Absence, Button, Dialog, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { z } from "zod";
import { optionalText, SendForm } from "@/components/send-form";
import type { CreatorView } from "@/lib/creators";
import { failureText, postJson, sendJson } from "@/lib/send-json";

export type ContactAccess = { readonly ready: boolean; readonly admin: boolean };

type Props = {
  readonly clientId: string;
  readonly creator: Pick<CreatorView, "id" | "name" | "hasContact">;
  readonly access: ContactAccess;
};

const revealedSchema = z.object({ contact: creatorContactSchema });
const setSchema = z.object({ kind: z.literal("set"), contact: creatorContactSchema });
const MESSAGES = {
  email: "Enter a full email address, or leave it empty.",
  phone: "Enter digits only, with an optional + and country code.",
  form: "Enter an email or a phone number.",
};

function SavedContact({ clientId, creator, admin }: Readonly<Omit<Props, "access"> & { admin: boolean }>) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const [shown, setShown] = useState<CreatorContact | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const url = `/api/c/${clientId}/creators/${creator.id}/contact`;
  const reveal = async () => {
    setBusy(true);
    const answer = await postJson(url, { kind: "reveal" }, revealedSchema);
    setBusy(false);
    setFailed(answer.kind === "ok" ? null : failureText(answer));
    if (answer.kind === "ok") setShown(answer.data.contact);
  };
  const erase = async () => {
    setBusy(true);
    const answer = await sendJson({ url, method: "POST", body: { kind: "erase" } });
    setBusy(false);
    setFailed(answer.kind === "ok" ? null : failureText(answer));
    if (answer.kind !== "ok") return;
    setShown(null);
    router.refresh();
  };
  return (
    <div className="flex flex-col gap-3">
      {shown === null ? (
        <Text as="p" className="m-0">
          {admin
            ? "Contact details are saved. Each time someone opens them, it is recorded."
            : "Contact details are saved. Only admins can open them."}
        </Text>
      ) : (
        <dl aria-label="Contact details" className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <Text as="dt" tone="secondary">
            Email
          </Text>
          <Text as="dd" className="m-0 min-w-0 [overflow-wrap:anywhere]">
            {shown.email ?? <Absence reason="not_set" spelled />}
          </Text>
          <Text as="dt" tone="secondary">
            Phone
          </Text>
          <Text as="dd" className="m-0">
            {shown.phone ?? <Absence reason="not_set" spelled />}
          </Text>
        </dl>
      )}
      {failed === null ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {failed}
        </Text>
      )}
      {asked ? (
        <Text as="p" className="m-0">
          This erases the email and phone for good. You can add new ones later.
        </Text>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {admin && shown === null ? (
          <Button disabled={busy} onClick={reveal}>
            Show details
          </Button>
        ) : null}
        <Button disabled={busy} onClick={asked ? erase : () => setAsked(true)}>
          {asked ? "Erase for good" : "Erase details"}
        </Button>
        {asked ? (
          <Button variant="ghost" disabled={busy} onClick={() => setAsked(false)}>
            Keep
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function ContactForm({ clientId, creator }: Readonly<Omit<Props, "access">>) {
  return (
    <SendForm
      request={{ url: `/api/c/${clientId}/creators/${creator.id}/contact`, method: "POST" }}
      schema={setSchema}
      messages={MESSAGES}
      submitLabel="Save details"
      read={(form) => ({
        kind: "set",
        contact: { email: optionalText(form, "email"), phone: optionalText(form, "phone") },
      })}
    >
      {(errors) => (
        <>
          <Field id="contact-email" name="email" label="Email" autoComplete="off" error={errors["email"]} />
          <Field
            id="contact-phone"
            name="phone"
            label="Phone"
            inputMode="tel"
            autoComplete="off"
            error={errors["phone"]}
          />
        </>
      )}
    </SendForm>
  );
}

function RemoveCreator({ clientId, creator, onRemoved }: Readonly<Omit<Props, "access"> & { onRemoved: () => void }>) {
  const router = useRouter();
  const [asked, setAsked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const remove = async () => {
    setBusy(true);
    const answer = await sendJson({
      url: `/api/c/${clientId}/creators/${creator.id}/archive`,
      method: "POST",
      body: {},
    });
    setBusy(false);
    if (answer.kind !== "ok") {
      setFailed(failureText(answer));
      return;
    }
    onRemoved();
    router.refresh();
  };
  return (
    <div className="flex flex-col items-start gap-2 border-t pt-4">
      {asked ? (
        <>
          <Text as="p" className="m-0">
            This takes {creator.name} off the list and erases their contact details for good. Past campaigns keep their
            results.
          </Text>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={remove}>
              Remove for good
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setAsked(false)}>
              Keep
            </Button>
          </div>
        </>
      ) : (
        <Button onClick={() => setAsked(true)}>Remove creator</Button>
      )}
      {failed === null ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {failed}
        </Text>
      )}
    </div>
  );
}

function ContactBody({ clientId, creator, access }: Readonly<Props>) {
  if (!access.ready) {
    return (
      <Text as="p" className="m-0">
        Contact details are off because this installation has no CREATOR_CONTACT_KEY. Add the key and restart the app to
        save them.
      </Text>
    );
  }
  return creator.hasContact ? (
    <SavedContact clientId={clientId} creator={creator} admin={access.admin} />
  ) : (
    <ContactForm clientId={clientId} creator={creator} />
  );
}

export function CreatorContact(props: Readonly<Props>) {
  const [open, setOpen] = useState(false);
  const { creator } = props;
  const word = creator.hasContact ? "Open" : "Add";
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={`${word} contact details for ${creator.name}`}>
          {word}
        </Button>
      </DialogTrigger>
      <DialogContent title={creator.name} description="Contact details are encrypted and never sent to AI.">
        <ContactBody {...props} />
        <RemoveCreator clientId={props.clientId} creator={creator} onRemoved={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

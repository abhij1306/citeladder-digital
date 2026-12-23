"use client";

import { ALERT_CHANNELS, LIMITS, newAlertRecipientSchema, type AlertChannel } from "@citeladder/core";
import { Button, Choice, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ALERT_CHANNEL_NAMES } from "@/lib/alert-words";
import { failureText, sendJson, type SendFailure } from "@/lib/send-json";

const ADDRESS: Readonly<
  Record<AlertChannel, { readonly label: string; readonly help: string; readonly error: string }>
> = {
  email: { label: "Email", help: "A team member's work email", error: "Enter a full email address." },
  whatsapp: {
    label: "WhatsApp number",
    help: "An Indian mobile number, or any number with its country code",
    error: "Enter a 10-digit Indian mobile number, or a number with its country code.",
  },
};

const LIST_FULL = `This client already has ${LIMITS.alertRecipients} people, the most allowed. Remove one first.`;

type Errors = Readonly<Partial<Record<"address" | "agreed" | "alerts", string>>>;

function formErrors(channel: AlertChannel, fields: readonly string[]): Errors {
  return {
    ...(fields.includes("address") ? { address: ADDRESS[channel].error } : {}),
    ...(fields.includes("agreed") ? { agreed: "Ask them first, then tick this box." } : {}),
    ...(fields.includes("alerts") ? { alerts: "Choose at least one." } : {}),
  };
}

function isConflict(failure: SendFailure, field: string): boolean {
  return failure.kind === "rejected" && failure.code === "conflict" && failure.fields.includes(field);
}

function focusFirst(form: HTMLFormElement, errors: Errors) {
  form.querySelector<HTMLInputElement>(`[name="${Object.keys(errors)[0]}"]`)?.focus();
}

const invalid = (error: string | undefined, id: string) =>
  error === undefined ? {} : { "aria-invalid": true, "aria-describedby": id };

function ErrorLine({ id, text }: Readonly<{ id: string; text: string | undefined }>) {
  return text === undefined ? null : (
    <Text as="p" id={id} variant="caption" className="m-0 text-negative">
      {text}
    </Text>
  );
}

function RecipientForm({ clientId, done }: Readonly<{ clientId: string; done: () => void }>) {
  const router = useRouter();
  const [channel, setChannel] = useState<AlertChannel>("email");
  const [errors, setErrors] = useState<Errors>({});
  const [notice, setNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const typed = {
      channel,
      address: data.get("address"),
      agreed: data.has("agreed"),
      alerts: data.has("alerts"),
      dailySummary: data.has("dailySummary"),
    };
    const parsed = newAlertRecipientSchema.safeParse(typed);
    setNotice(undefined);
    if (!parsed.success) {
      const next = formErrors(
        channel,
        parsed.error.issues.map((issue) => String(issue.path[0])),
      );
      setErrors(next);
      focusFirst(form, next);
      return;
    }
    setErrors({});
    setBusy(true);
    const sent = await sendJson({ url: `/api/c/${clientId}/alert-recipients`, method: "POST", body: typed });
    setBusy(false);
    if (sent.kind === "ok") {
      done();
      router.refresh();
      return;
    }
    if (isConflict(sent, "address")) {
      const taken = { address: "This person is already on the list." };
      setErrors(taken);
      focusFirst(form, taken);
      return;
    }
    setNotice(isConflict(sent, "recipients") ? LIST_FULL : failureText(sent));
  };

  const address = ADDRESS[channel];
  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <Text as="legend" variant="label" className="p-0">
          Send by
        </Text>
        <div className="flex flex-wrap gap-x-4">
          {ALERT_CHANNELS.map((option) => (
            <Choice
              key={option}
              name="channel"
              value={option}
              label={ALERT_CHANNEL_NAMES[option]}
              checked={channel === option}
              onChange={() => {
                setChannel(option);
                setErrors({});
                setNotice(undefined);
              }}
            />
          ))}
        </div>
      </fieldset>
      <Field
        key={channel}
        id="recipient-address"
        name="address"
        type={channel === "email" ? "email" : "tel"}
        label={address.label}
        help={address.help}
        autoComplete="off"
        error={errors.address}
      />
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <Text as="legend" variant="label" className="p-0">
          Messages
        </Text>
        <Choice
          type="checkbox"
          name="alerts"
          label="Alerts, as they are raised"
          defaultChecked
          {...invalid(errors.alerts, "recipient-messages-error")}
        />
        <Choice
          type="checkbox"
          name="dailySummary"
          label="Daily summary, at 09:00 IST"
          defaultChecked
          {...invalid(errors.alerts, "recipient-messages-error")}
        />
        <ErrorLine id="recipient-messages-error" text={errors.alerts} />
      </fieldset>
      {channel === "whatsapp" ? (
        <div className="flex flex-col gap-1">
          <Choice
            type="checkbox"
            name="agreed"
            label="They agreed to get these messages on WhatsApp"
            {...invalid(errors.agreed, "recipient-agreed-error")}
          />
          <ErrorLine id="recipient-agreed-error" text={errors.agreed} />
        </div>
      ) : null}
      {notice === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Add person
        </Button>
      </div>
    </form>
  );
}

export function AddRecipient({ clientId, allowed }: Readonly<{ clientId: string; allowed: boolean }>) {
  const [open, setOpen] = useState(false);
  if (!allowed) {
    return (
      <Button disabled title="Only admins change who gets messages">
        Add person
      </Button>
    );
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>Add person</Button>
      </DialogTrigger>
      <DialogContent title="Add person" description="Messages go to your team, never to the client's customers.">
        <RecipientForm clientId={clientId} done={() => setOpen(false)} />
      </DialogContent>
    </Dialog>
  );
}

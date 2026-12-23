"use client";

import { Button, Choice, Dialog, DialogClose, DialogContent, DialogTrigger, Field, Text } from "@citeladder/ui";
import { useRouter } from "next/navigation";
import { newSegmentSchema } from "@citeladder/core";
import { useState, type FormEvent } from "react";
import {
  awaitsWorker,
  freshKey,
  keyForChange,
  outcomeNotice,
  sendWrite,
  writeFailureText,
  type Notice,
} from "@/lib/send-write";

const WHO = [
  { value: "email", label: "Email opted in" },
  { value: "whatsapp", label: "WhatsApp opted in" },
  { value: "city", label: "Lives in a city" },
] as const;

const INVALID: Readonly<Record<string, string>> = {
  name: "Enter a name with letters or digits, up to 80 characters.",
  city: "Enter the city, such as Pune.",
};

type Errors = Readonly<Record<"name" | "city", string | undefined>>;

type FormProps = Readonly<{ url: string; done: () => void; busy: boolean; setBusy: (busy: boolean) => void }>;

function SegmentForm({ url, done, busy, setBusy }: FormProps) {
  const router = useRouter();
  const [held, setHeld] = useState(freshKey);
  const [who, setWho] = useState<string>("email");
  const [errors, setErrors] = useState<Errors>({ name: undefined, city: undefined });
  const [notice, setNotice] = useState<Notice | undefined>();

  const show = (form: HTMLFormElement, fields: readonly string[]) => {
    const next: Errors = {
      name: fields.includes("name") ? INVALID["name"] : undefined,
      city: fields.includes("city") ? INVALID["city"] : undefined,
    };
    setErrors(next);
    const first = (["name", "city"] as const).find((field) => next[field] !== undefined);
    if (first !== undefined) form.querySelector<HTMLInputElement>(`[name="${first}"]`)?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setNotice(undefined);
    const fields = Object.fromEntries(new FormData(form));
    const used = keyForChange(held, fields);
    const parsed = newSegmentSchema.safeParse({ ...fields, key: used.key });
    if (!parsed.success) {
      show(
        form,
        parsed.error.issues.map((issue) => String(issue.path[0])),
      );
      return;
    }
    setErrors({ name: undefined, city: undefined });
    setBusy(true);
    const sent = await sendWrite({ url, method: "POST", body: parsed.data });
    setBusy(false);
    setHeld(awaitsWorker(sent) ? used : freshKey());
    switch (sent.kind) {
      case "rejected":
        if (sent.code === "invalid") show(form, sent.fields);
        else setNotice({ tone: "problem", text: writeFailureText(sent) });
        return;
      case "failed":
        setNotice({ tone: "problem", text: writeFailureText(sent) });
        return;
      case "outcome": {
        const outcome = outcomeNotice(sent.outcome, "Twenty");
        if (outcome !== null) {
          setNotice(outcome);
          return;
        }
        done();
        router.refresh();
        return;
      }
      default: {
        const unreachable: never = sent;
        return unreachable;
      }
    }
  };

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      <Field id="segment-name" name="name" label="Name" autoComplete="off" error={errors.name} />
      <fieldset className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
        <Text as="legend" variant="label" className="p-0">
          Who is in it
        </Text>
        <div className="flex flex-col">
          {WHO.map((option) => (
            <Choice
              key={option.value}
              name="who"
              value={option.value}
              label={option.label}
              checked={who === option.value}
              onChange={() => setWho(option.value)}
            />
          ))}
        </div>
      </fieldset>
      {who === "city" ? (
        <Field id="segment-city" name="city" label="City" autoComplete="off" error={errors.city} />
      ) : null}
      {notice === undefined ? null : (
        <Text
          as="p"
          role={notice.tone === "problem" ? "alert" : "status"}
          className={notice.tone === "problem" ? "m-0 text-negative" : "m-0"}
        >
          {notice.text}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Create segment
        </Button>
      </div>
    </form>
  );
}

export function NewSegmentDialog({ clientId }: Readonly<{ clientId: string }>) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(busy ? open : next)}>
      <DialogTrigger asChild>
        <Button variant="primary">New segment</Button>
      </DialogTrigger>
      <DialogContent
        title="New segment"
        description="The rule runs in Twenty. Contacts, reach and flows fill in after the next sync."
      >
        <SegmentForm url={`/api/c/${clientId}/segments`} done={() => setOpen(false)} busy={busy} setBusy={setBusy} />
      </DialogContent>
    </Dialog>
  );
}

"use client";

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Field,
  Menu,
  MenuContent,
  MenuItem,
  MenuLabel,
  MenuSeparator,
  MenuTrigger,
  Text,
} from "@citeladder/ui";
import { ChevronDown, ExternalLink, MoreHorizontal } from "lucide-react";
import { engineAnswerSchema, type EngineAnswer } from "@citeladder/core";
import { useRef, useState, type FormEvent } from "react";
import { z } from "zod";
import type { RowMenu } from "@/lib/campaigns";
import { freshKey, keyForChange, queuedText, type HeldKey } from "@/lib/send-write";

const VERBS = ["schedule", "pause", "test"] as const;
type Verb = (typeof VERBS)[number];
type CampaignTarget = { readonly ref: string; readonly name: string };

const problemSchema = z.object({ error: z.object({ fields: z.array(z.string()).default([]) }) });

type Sent =
  | { readonly kind: "done" }
  | { readonly kind: "field"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string }
  | { readonly kind: "waiting"; readonly text: string };

const FAILED = "The change was not sent. Check your connection and try again.";
const DONE = "Listmonk has the change. This table shows it after the next engine sync.";

type VerbCopy = { readonly item: string; readonly title: string; readonly submit: string; readonly invalid: string };

const copy: Record<Verb, VerbCopy> = {
  schedule: { item: "Schedule…", title: "Schedule", submit: "Schedule", invalid: "Choose a date and time." },
  pause: {
    item: "Pause",
    title: "Pause",
    submit: "Pause campaign",
    invalid: "This change was not accepted. Reload the page and try again.",
  },
  test: {
    item: "Send test…",
    title: "Send a test of",
    submit: "Send test",
    invalid: "Enter 1 to 5 email addresses, separated by commas.",
  },
};

async function sendChange(url: string, body: unknown, verb: Verb): Promise<Sent> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const json: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const fields = problemSchema.safeParse(json);
      return fields.success && fields.data.error.fields.length > 0
        ? { kind: "field", text: copy[verb].invalid }
        : { kind: "waiting", text: FAILED };
    }
    const parsed = engineAnswerSchema.safeParse(json);
    return parsed.success ? outcomeText(parsed.data.outcome) : { kind: "waiting", text: FAILED };
  } catch {
    return { kind: "waiting", text: FAILED };
  }
}

function outcomeText(outcome: EngineAnswer): Sent {
  switch (outcome.kind) {
    case "applied":
    case "unchanged":
      return { kind: "done" };
    case "drifted":
      return { kind: "notice", text: `The campaign changed in Listmonk: ${outcome.note}. Reload to see it.` };
    case "refused":
      return { kind: "notice", text: `Listmonk did not accept the change: ${outcome.note}` };
    case "not_connected":
      return { kind: "notice", text: "Listmonk is not connected for this client." };
    case "unsupported":
      return { kind: "notice", text: "Change this campaign through Actions or in its own tool." };
    case "failed":
      return {
        kind: "notice",
        text: "Listmonk did not confirm the change. Check the campaign in Listmonk before trying again.",
      };
    case "past":
      return { kind: "field", text: "Choose a valid time in the future." };
    case "expired":
      return {
        kind: "notice",
        text: "The change waited too long for the worker, so nothing changed. Send it again if it is still wanted.",
      };
    case "queued":
      return { kind: "waiting", text: queuedText("Listmonk") };
    case "unavailable":
      return {
        kind: "waiting",
        text: "The worker did not take the change. Reload the page to check the campaign before trying again.",
      };
    default: {
      const unreachable: never = outcome;
      return unreachable;
    }
  }
}

function bodyFor(verb: Verb, value: string) {
  switch (verb) {
    case "schedule":
      return { at: value };
    case "pause":
      return {};
    case "test":
      return {
        to: value
          .split(",")
          .map((address) => address.trim())
          .filter((address) => address !== ""),
      };
    default: {
      const unreachable: never = verb;
      return unreachable;
    }
  }
}

function ChangeForm({
  verb,
  url,
  timeZone,
  held,
  onSent,
}: Readonly<{
  verb: Verb;
  url: string;
  timeZone: string;
  held: HeldKey;
  onSent: (sent: { pending: boolean; held?: HeldKey }) => void;
}>) {
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Sent | undefined>();
  const fieldId = `campaign-${verb}-field`;
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (verb !== "pause" && value.trim() === "") {
      setResult({ kind: "field", text: copy[verb].invalid });
      document.getElementById(fieldId)?.focus();
      return;
    }
    setBusy(true);
    onSent({ pending: true });
    const body = bodyFor(verb, value);
    const used = keyForChange(held, { verb, body });
    const sent = await sendChange(url, { ...body, key: used.key }, verb);
    setBusy(false);
    onSent({ pending: false, held: sent.kind === "waiting" ? used : freshKey() });
    setResult(sent);
    if (sent.kind === "field") document.getElementById(fieldId)?.focus();
  };
  if (result?.kind === "done") {
    return (
      <div className="flex flex-col gap-4">
        <Text as="p" role="status" className="m-0">
          {DONE}
        </Text>
        <div className="flex justify-end">
          <DialogClose asChild>
            <Button variant="primary">Close</Button>
          </DialogClose>
        </div>
      </div>
    );
  }
  const hasField = verb !== "pause";
  const fieldError = hasField && result?.kind === "field" ? result.text : undefined;
  const notice = result?.kind === "notice" || (!hasField && result?.kind === "field") ? result.text : undefined;
  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-4">
      {verb === "schedule" ? (
        <Field
          id={fieldId}
          type="datetime-local"
          label="Send at"
          help={`Time in ${timeZone}.`}
          error={fieldError}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : null}
      {verb === "test" ? (
        <Field
          id={fieldId}
          type="text"
          inputMode="email"
          autoComplete="off"
          label="Send to"
          help="Up to 5 email addresses, separated by commas."
          error={fieldError}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      ) : null}
      {notice !== undefined ? (
        <Text as="p" role="alert" className="m-0 text-negative">
          {notice}
        </Text>
      ) : null}
      {result?.kind === "waiting" ? (
        <Text as="p" role="status" className="m-0">
          {result.text}
        </Text>
      ) : null}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          {copy[verb].submit}
        </Button>
      </div>
    </form>
  );
}

function EngineLinkItem({ label, href }: Readonly<{ label: string; href: string }>) {
  return (
    <MenuItem asChild>
      <a href={href} target="_blank" rel="noreferrer">
        <ExternalLink aria-hidden />
        {label}
      </a>
    </MenuItem>
  );
}

export function CampaignRowActions({
  clientId,
  timeZone,
  campaign,
  menu,
}: Readonly<{ clientId: string; timeZone: string; campaign: CampaignTarget; menu: RowMenu }>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [verb, setVerb] = useState<Verb | undefined>();
  const [pending, setPending] = useState(false);
  const [held, setHeld] = useState(freshKey);
  if (menu.kind === "none") return null;
  const sentChange = (sent: { pending: boolean; held?: HeldKey }) => {
    setPending(sent.pending);
    if (sent.held !== undefined) setHeld(sent.held);
  };
  const url = (chosen: Verb) => `/api/c/${clientId}/campaigns/${encodeURIComponent(campaign.ref)}/${chosen}`;
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label={`More for ${campaign.name}`}>
            <MoreHorizontal aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          {menu.kind === "link" ? <EngineLinkItem label={menu.label} href={menu.href} /> : null}
          {menu.kind === "email" && !menu.connected ? (
            <MenuLabel>Connect Listmonk to change this campaign</MenuLabel>
          ) : null}
          {menu.kind === "email"
            ? VERBS.map((choice) => (
                <MenuItem
                  key={choice}
                  disabled={!menu.connected || !menu.verbs.includes(choice)}
                  onSelect={() => setVerb(choice)}
                >
                  {copy[choice].item}
                </MenuItem>
              ))
            : null}
          {menu.kind === "email" && menu.editor !== null ? (
            <>
              <MenuSeparator />
              <EngineLinkItem label="Open in Listmonk" href={menu.editor} />
            </>
          ) : null}
        </MenuContent>
      </Menu>
      <Dialog
        open={verb !== undefined}
        onOpenChange={(open) => {
          if (!open && !pending) setVerb(undefined);
        }}
      >
        {verb === undefined ? null : (
          <DialogContent
            key={verb}
            title={`${copy[verb].title} ${campaign.name}`}
            description={verb === "pause" ? "Listmonk stops sending it. You can resume it in Listmonk." : undefined}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            <ChangeForm verb={verb} url={url(verb)} timeZone={timeZone} held={held} onSent={sentChange} />
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

export type NewCampaignLinks = { readonly email: string | null; readonly social: string | null };

export function NewCampaignMenu({ links }: Readonly<{ links: NewCampaignLinks }>) {
  const choices = [
    { key: "email", label: "Email in Listmonk", href: links.email },
    { key: "social", label: "Social post in Postiz", href: links.social },
  ];
  return (
    <Menu>
      <MenuTrigger asChild>
        <Button variant="primary">
          New campaign
          <ChevronDown aria-hidden />
        </Button>
      </MenuTrigger>
      <MenuContent align="end">
        {choices.map((choice) =>
          choice.href === null ? (
            <MenuItem key={choice.key} disabled>
              {`${choice.label}: not connected`}
            </MenuItem>
          ) : (
            <EngineLinkItem key={choice.key} label={choice.label} href={choice.href} />
          ),
        )}
      </MenuContent>
    </Menu>
  );
}

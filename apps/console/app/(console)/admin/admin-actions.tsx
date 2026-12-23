"use client";

import {
  DEFAULT_TIMEZONE,
  LIMITS,
  newClientSchema,
  newServiceKeySchema,
  newUserSchema,
  RUNWAY_MODEL_NAMES,
  runwaySecondsText,
  runwaySettingsSchema,
  type RunwayModel,
  type RunwaySettings,
  type ServiceKey,
  type UserChange,
  type UserRole,
} from "@citeladder/core";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
  Text,
} from "@citeladder/ui";
import { MoreHorizontal } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { formText } from "@/lib/form-text";
import { failureText, sendJson } from "@/lib/send-json";
import { FormDialog } from "./form-dialog";

export function AddClientDialog() {
  return (
    <FormDialog
      trigger="Add client"
      title="Add a client"
      submit="Add client"
      url="/api/admin/clients"
      next={(values) => `/c/${formText(values, "slug")}`}
      schema={newClientSchema}
      fields={[
        {
          kind: "text",
          name: "name",
          label: "Name",
          invalid: `Enter a name of up to ${LIMITS.clientNameChars} characters.`,
        },
        {
          kind: "text",
          name: "slug",
          label: "Client ID",
          help: "Used in links and database names. 2 to 32 lower-case letters, digits or underscores.",
          invalid: "Use 2 to 32 lower-case letters, digits or underscores.",
          conflict: "A client with this ID already exists. Choose another ID.",
        },
        {
          kind: "text",
          name: "timezone",
          label: "Time zone",
          defaultValue: DEFAULT_TIMEZONE,
          invalid: "Enter an IANA time zone, such as Asia/Kolkata.",
        },
        {
          kind: "choice",
          name: "businessModel",
          label: "How they sell",
          options: [
            { value: "ecommerce", label: "Online store" },
            { value: "lead_gen", label: "Leads" },
          ],
          invalid: "Choose how this client sells.",
        },
      ]}
    />
  );
}

export function InviteUserDialog() {
  return (
    <FormDialog
      trigger="Invite user"
      title="Invite a user"
      submit="Invite user"
      url="/api/admin/users"
      schema={newUserSchema}
      fields={[
        {
          kind: "text",
          name: "name",
          label: "Name",
          invalid: `Enter a name of up to ${LIMITS.userNameChars} characters.`,
        },
        {
          kind: "text",
          name: "email",
          label: "Work email",
          type: "email",
          help: "The email they sign in with through Cloudflare Access.",
          invalid: "Enter an email address, such as name@example.com.",
          conflict: "This email is already a user.",
        },
        {
          kind: "choice",
          name: "role",
          label: "Role",
          options: [
            { value: "marketer", label: "Marketer" },
            { value: "admin", label: "Admin" },
          ],
          invalid: "Choose a role.",
        },
      ]}
    />
  );
}

export function ServiceKeyDialog({
  service,
  name,
  help,
  stored,
}: Readonly<{ service: ServiceKey; name: string; help: string; stored: boolean }>) {
  return (
    <FormDialog
      trigger={stored ? "Replace key" : "Add key"}
      quiet
      title={stored ? `Replace the ${name} key` : `Add the ${name} key`}
      submit="Save key"
      url={`/api/admin/keys/${service}`}
      schema={newServiceKeySchema}
      fields={[
        {
          kind: "text",
          name: "key",
          label: "API key",
          type: "password",
          help: `${help} Saved encrypted and never shown again.`,
          invalid: `Paste the API key: at least ${LIMITS.serviceKeyMinChars} characters, without spaces.`,
        },
      ]}
    />
  );
}

export function ServiceKeyMenu({ service, name }: Readonly<{ service: ServiceKey; name: string }>) {
  return (
    <RowMenu
      label={`More for ${name}`}
      choices={[
        {
          verb: "Remove key",
          title: `Remove the ${name} key?`,
          body: "New data from this service stops for every client. Data that has already loaded stays.",
          url: `/api/admin/keys/${service}`,
          change: { stored: false },
        },
      ]}
    />
  );
}

const RUNWAY_NAMES: Readonly<Record<RunwayModel, string>> = {
  "gen4.5": "Runway Gen-4.5",
  "gemini_omni_flash_1.2": "Google Gemini Omni Flash 1.2",
  "kling3.0_standard": "Kling 3.0 Standard, with sound",
  seedance2_mini: "Seedance 2 Mini, with sound",
  seedance2_fast: "Seedance 2 Fast, with sound",
  "veo3.1_fast": "Google Veo 3.1 Fast, with sound",
};

export type RunwayValues = Omit<RunwaySettings, "key">;

export function RunwayDialog({ stored, values }: Readonly<{ stored: boolean; values: RunwayValues }>) {
  return (
    <FormDialog
      trigger={stored ? "Change" : "Set up"}
      quiet
      title="Set up AI videos with Runway"
      submit="Save"
      url="/api/admin/runway"
      schema={runwaySettingsSchema}
      fields={[
        {
          kind: "text",
          name: "key",
          label: "API key",
          type: "password",
          help: stored
            ? "Leave empty to keep the saved key."
            : "From dev.runwayml.com. Runway charges your account there for each video. Saved encrypted and never shown again.",
          invalid: `Paste the API key: at least ${LIMITS.serviceKeyMinChars} characters, without spaces.`,
        },
        {
          kind: "select",
          name: "model",
          label: "Model",
          defaultValue: values.model,
          options: RUNWAY_MODEL_NAMES.map((model) => ({
            value: model,
            label: `${RUNWAY_NAMES[model]} (${runwaySecondsText(model)} seconds)`,
          })),
          invalid: "Choose a model.",
        },
        {
          kind: "text",
          name: "seconds",
          label: "Seconds in each video",
          inputMode: "numeric",
          defaultValue: String(values.seconds),
          invalid: "Enter a length this model makes, shown next to its name.",
        },
        {
          kind: "text",
          name: "rupees_per_video",
          label: "Cost of one video (₹)",
          inputMode: "numeric",
          defaultValue: String(values.rupees_per_video),
          help: "Runway bills in US dollars per second. Work this out from its price list, with tax.",
          invalid: "Enter whole rupees, 1 or more.",
        },
        {
          kind: "text",
          name: "videos_per_month",
          label: "Most videos for each client in a month",
          inputMode: "numeric",
          defaultValue: String(values.videos_per_month),
          invalid: `Enter a whole number from 1 to ${LIMITS.videosPerMonthMax}.`,
        },
        {
          kind: "text",
          name: "rupees_per_month",
          label: "Most spend for each client in a month (₹)",
          inputMode: "numeric",
          defaultValue: String(values.rupees_per_month),
          invalid: "Enter at least the cost of one video.",
        },
      ]}
    />
  );
}

export function RunwayMenu() {
  return (
    <RowMenu
      label="More for AI videos"
      choices={[
        {
          verb: "Turn off",
          title: "Turn off AI videos?",
          body: "Nobody can make a new video, and the saved key is removed. Videos already made stay.",
          url: "/api/admin/runway",
          change: { on: false },
        },
      ]}
    />
  );
}

type Confirm = {
  readonly title: string;
  readonly body: string;
  readonly verb: string;
  readonly url: string;
  readonly change: unknown;
};

function RowMenu({ label, choices }: Readonly<{ label: string; choices: readonly Confirm[] }>) {
  const router = useRouter();
  const [pending, setPending] = useState<Confirm | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const confirm = async (choice: Confirm) => {
    setBusy(true);
    setNotice(undefined);
    const result = await sendJson({ url: choice.url, method: "PATCH", body: choice.change });
    setBusy(false);
    if (result.kind !== "ok") {
      setNotice(failureText(result));
      return;
    }
    setPending(undefined);
    router.refresh();
  };
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label={label}>
            <MoreHorizontal aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          {choices.map((choice) => (
            <MenuItem
              key={choice.verb}
              onSelect={() => {
                setNotice(undefined);
                setPending(choice);
              }}
            >
              {choice.verb}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <Dialog
        open={pending !== undefined}
        onOpenChange={(open) => {
          if (!open) setPending(undefined);
        }}
      >
        {pending === undefined ? null : (
          <DialogContent
            title={pending.title}
            description={pending.body}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              trigger.current?.focus();
            }}
          >
            {notice === undefined ? null : (
              <Text as="p" role="alert" className="m-0 text-negative">
                {notice}
              </Text>
            )}
            <div className="flex justify-end gap-2">
              <DialogClose asChild>
                <Button variant="ghost">Cancel</Button>
              </DialogClose>
              <Button variant="primary" disabled={busy} onClick={() => confirm(pending)}>
                {pending.verb}
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}

export function ClientRowMenu({ id, name }: Readonly<{ id: string; name: string }>) {
  return (
    <RowMenu
      label={`More for ${name}`}
      choices={[
        {
          verb: "Archive client",
          title: `Archive ${name}?`,
          body: "Its checks stop running and it leaves the client switcher. Its data stays until offboarding.",
          url: `/api/admin/clients/${id}`,
          change: { active: false },
        },
      ]}
    />
  );
}

export function UserRowMenu({
  id,
  name,
  role,
  active,
}: Readonly<{ id: string; name: string; role: UserRole; active: boolean }>) {
  const nextRole: UserRole = role === "admin" ? "marketer" : "admin";
  const url = `/api/admin/users/${id}`;
  const roleChange: UserChange = { kind: "role", role: nextRole };
  const activeChange: UserChange = { kind: "active", active: !active };
  return (
    <RowMenu
      label={`More for ${name}`}
      choices={[
        {
          verb: nextRole === "admin" ? "Make admin" : "Make marketer",
          title: `Change ${name}'s role?`,
          body:
            nextRole === "admin"
              ? "Admins can add and archive clients and manage users."
              : "Marketers work on clients but cannot open Admin.",
          url,
          change: roleChange,
        },
        {
          verb: active ? "Deactivate user" : "Reactivate user",
          title: active ? `Deactivate ${name}?` : `Reactivate ${name}?`,
          body: active ? "They can no longer open the Console." : "They can open the Console again.",
          url,
          change: activeChange,
        },
      ]}
    />
  );
}

"use client";

import {
  ALL_CAMPAIGNS,
  LIMITS,
  skillInputValuesSchema,
  type SkillInputField,
  type SkillInputs,
} from "@citeladder/core";
import type { SkillChoices } from "@citeladder/db";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTrigger,
  Field,
  Menu,
  MenuContent,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
  Text,
} from "@citeladder/ui";
import { ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { failureText } from "@/lib/send-json";
import { reportPath, runOutcomeSchema } from "@/lib/skill-run";

export type RunnableSkill = {
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly inputs: SkillInputs;
};

type Drafts = Readonly<Record<string, string>>;
type Errors = Readonly<Record<string, string>>;
type Option = { readonly value: string; readonly label: string };

const FIELD_ERRORS: Readonly<Record<SkillInputField["kind"], string>> = {
  period_days: `Enter a whole number of days from 1 to ${LIMITS.periodDaysMax}.`,
  campaign: "Choose a campaign from the list.",
  account: `Enter the account id in at most ${LIMITS.externalIdBytes} characters, or leave it empty.`,
  product: "Choose a product.",
  url: "Enter a full page address starting with https://, or leave it empty.",
  month: "Choose a month.",
};

const NOT_SENT = "The run was not started. Check your connection and try again.";

function firstDrafts(inputs: SkillInputs): Drafts {
  return Object.fromEntries(
    inputs.fields.map((field) => {
      switch (field.kind) {
        case "period_days":
          return [field.key, String(field.default)];
        case "campaign":
          return [field.key, ALL_CAMPAIGNS];
        default:
          return [field.key, ""];
      }
    }),
  );
}

function rawValue(field: SkillInputField, draft: string): string | number | null {
  const text = draft.trim();
  switch (field.kind) {
    case "period_days":
      return text === "" ? Number.NaN : Number(text);
    case "campaign":
    case "product":
      return text;
    case "account":
    case "url":
    case "month":
      return text === "" ? null : text;
    default: {
      const unreachable: never = field;
      return unreachable;
    }
  }
}

function optionsFor(field: SkillInputField, choices: SkillChoices): readonly Option[] {
  if (field.kind === "campaign") {
    return [
      { value: ALL_CAMPAIGNS, label: "All campaigns" },
      ...choices.campaigns
        .filter((campaign) => campaign.platform === field.platform)
        .map((campaign) => ({ value: campaign.ref, label: campaign.name })),
    ];
  }
  if (field.kind === "product") {
    return choices.products.map((product) => ({ value: product.id, label: product.title }));
  }
  return [];
}

function fieldId(skill: string, key: string): string {
  return `skill-${skill}-${key}`;
}

type ChoiceFieldProps = {
  readonly id: string;
  readonly label: string;
  readonly options: readonly Option[];
  readonly value: string;
  readonly error: string | undefined;
  readonly onChange: (value: string) => void;
};

function ChoiceField({ id, label, options, value, error, onChange }: Readonly<ChoiceFieldProps>) {
  const chosen = options.find((option) => option.value === value);
  const errorId = `${id}-error`;
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Text as="span" id={`${id}-label`} variant="label">
        {label}
      </Text>
      <Menu>
        <MenuTrigger asChild>
          <Button
            id={id}
            aria-labelledby={`${id}-label ${id}`}
            aria-invalid={error === undefined ? undefined : true}
            aria-describedby={error === undefined ? undefined : errorId}
            className="w-full min-w-0 justify-between font-normal"
          >
            <span className="min-w-0 truncate">{chosen?.label ?? "Choose"}</span>
            <ChevronDown aria-hidden />
          </Button>
        </MenuTrigger>
        <MenuContent align="start">
          <MenuRadioGroup value={value} onValueChange={onChange}>
            {options.map((option) => (
              <MenuRadioItem key={option.value} value={option.value}>
                <span className="min-w-0 truncate">{option.label}</span>
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuContent>
      </Menu>
      {error === undefined ? null : (
        <Text as="p" id={errorId} variant="caption" className="m-0 text-negative">
          {error}
        </Text>
      )}
    </div>
  );
}

const FIELD_HELP: Readonly<Partial<Record<SkillInputField["kind"], string>>> = {
  account: "Leave empty to use the connected account.",
  url: "Leave empty to check the 20 products with the most ad spend.",
  month: "Leave empty for the last full month.",
};

function InputField({
  skill,
  field,
  choices,
  state,
}: Readonly<{
  skill: string;
  field: SkillInputField;
  choices: SkillChoices;
  state: { drafts: Drafts; errors: Errors; set: (key: string, value: string) => void };
}>) {
  const id = fieldId(skill, field.key);
  const value = state.drafts[field.key] ?? "";
  const error = state.errors[field.key];
  if (field.kind === "campaign" || field.kind === "product") {
    return (
      <ChoiceField
        id={id}
        label={field.label}
        options={optionsFor(field, choices)}
        value={value}
        error={error}
        onChange={(next) => state.set(field.key, next)}
      />
    );
  }
  const typed = {
    period_days: { type: "number", inputMode: "numeric" as const, min: 1, max: LIMITS.periodDaysMax },
    account: { type: "text" },
    url: { type: "url" },
    month: { type: "month" },
  }[field.kind];
  return (
    <Field
      id={id}
      label={field.label}
      value={value}
      error={error}
      help={FIELD_HELP[field.kind]}
      onChange={(event) => state.set(field.key, event.currentTarget.value)}
      {...typed}
    />
  );
}

async function startRun(url: string, inputs: unknown) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inputs }),
    });
    const parsed = runOutcomeSchema.safeParse(await response.json().catch(() => undefined));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

function RunForm({
  clientId,
  skill,
  choices,
}: Readonly<{ clientId: string; skill: RunnableSkill; choices: SkillChoices }>) {
  const router = useRouter();
  const [drafts, setDrafts] = useState<Drafts>(() => firstDrafts(skill.inputs));
  const [errors, setErrors] = useState<Errors>({});
  const [problem, setProblem] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const set = (key: string, value: string) => setDrafts((current) => ({ ...current, [key]: value }));

  const showErrors = (next: Errors) => {
    setErrors(next);
    const first = skill.inputs.fields.find((field) => next[field.key] !== undefined);
    if (first !== undefined) document.getElementById(fieldId(skill.key, first.key))?.focus();
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProblem(undefined);
    const raw = Object.fromEntries(
      skill.inputs.fields.map((field) => [field.key, rawValue(field, drafts[field.key] ?? "")]),
    );
    const parsed = skillInputValuesSchema(skill.inputs).safeParse(raw);
    if (!parsed.success) {
      const keys = new Set(parsed.error.issues.map((issue) => String(issue.path[0])));
      showErrors(
        Object.fromEntries(
          skill.inputs.fields
            .filter((field) => keys.has(field.key))
            .map((field) => [field.key, FIELD_ERRORS[field.kind]]),
        ),
      );
      return;
    }
    setErrors({});
    setBusy(true);
    const outcome = await startRun(`/api/c/${clientId}/skills/${skill.key}/runs`, parsed.data);
    setBusy(false);
    if (outcome === undefined) {
      setProblem(NOT_SENT);
    } else if ("run_id" in outcome) {
      router.push(reportPath(clientId, outcome.run_id));
    } else if ("refused" in outcome) {
      setProblem(outcome.refused.message);
    } else {
      setProblem(failureText({ kind: "rejected", code: "invalid", fields: outcome.error.fields }));
    }
  };

  return (
    <form noValidate onSubmit={submit} className="m-0 flex flex-col gap-4">
      {skill.inputs.fields.map((field) => (
        <InputField key={field.key} skill={skill.key} field={field} choices={choices} state={{ drafts, errors, set }} />
      ))}
      {problem === undefined ? null : (
        <Text as="p" role="alert" className="m-0 text-negative">
          {problem}
        </Text>
      )}
      <div className="flex justify-end gap-2">
        <DialogClose asChild>
          <Button variant="ghost">Cancel</Button>
        </DialogClose>
        <Button type="submit" variant="primary" disabled={busy}>
          Run skill
        </Button>
      </div>
    </form>
  );
}

export type RunSkillProps = {
  readonly clientId: string;
  readonly skill: RunnableSkill;
  readonly choices: SkillChoices;
  readonly blockedBy: string | undefined;
};

export function RunSkill({ clientId, skill, choices, blockedBy }: Readonly<RunSkillProps>) {
  if (blockedBy !== undefined) {
    return (
      <Button disabled aria-describedby={blockedBy} aria-label={`Run ${skill.title}`}>
        Run
      </Button>
    );
  }
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button aria-label={`Run ${skill.title}`}>Run</Button>
      </DialogTrigger>
      <DialogContent title={`Run ${skill.title}`} description={skill.description}>
        <RunForm clientId={clientId} skill={skill} choices={choices} />
      </DialogContent>
    </Dialog>
  );
}

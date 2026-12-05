import { createHash, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import {
  CREDENTIAL_ROLES,
  FLOW_PARAMS,
  flowSettingsSchema,
  templateFileSchema,
  type CredentialRole,
  type FlowParamValue,
  type FlowParams,
  type FlowSettings,
  type FlowTemplate,
  type N8nNode,
  type TemplateFile,
} from "./schemas.ts";

export function templateDir(): string {
  return join(import.meta.dirname, "../../../deploy/n8n/templates");
}
export const WEBHOOK_NODE_TYPE = "n8n-nodes-base.webhook";
const WEBHOOK_SECRET_BYTES = 9;

export function loadTemplate(template: FlowTemplate): TemplateFile {
  const file = templateFileSchema.parse(JSON.parse(readFileSync(join(templateDir(), `${template}.json`), "utf8")));
  if (file.staticData.global.template !== template) throw new Error(`template file ${template} declares another key`);
  return file;
}

export function templateDefaults(template: FlowTemplate): FlowParams {
  return FLOW_PARAMS[template].parse(loadTemplate(template).staticData.global.params);
}

export function parseParams(
  template: FlowTemplate,
  params: Readonly<Record<string, unknown>>,
): { readonly kind: "valid"; readonly params: FlowParams } | { readonly kind: "invalid"; readonly note: string } {
  const parsed = FLOW_PARAMS[template].safeParse(params);
  if (parsed.success) return { kind: "valid", params: parsed.data };
  return {
    kind: "invalid",
    note: issuesNote(parsed.error.issues),
  };
}

function issuesNote(issues: readonly z.core.$ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ");
}

export function stableUuid(seed: string): string {
  const hex = createHash("sha256").update(seed).digest("hex");
  return [hex.slice(0, 8), hex.slice(8, 12), `5${hex.slice(13, 16)}`, `8${hex.slice(17, 20)}`, hex.slice(20, 32)].join(
    "-",
  );
}

export type SendStep = { readonly node: string; readonly sendsOfferCode: boolean };

export const FLOW_SEND_STEPS: Readonly<Record<FlowTemplate, readonly SendStep[]>> = {
  abandoned_checkout: [
    { node: "WhatsApp reminder", sendsOfferCode: false },
    { node: "Email offer", sendsOfferCode: true },
  ],
  welcome_series: [
    { node: "Welcome email", sendsOfferCode: false },
    { node: "First order offer", sendsOfferCode: true },
  ],
  repeat_purchase: [
    { node: "WhatsApp nudge", sendsOfferCode: false },
    { node: "Repeat purchase email", sendsOfferCode: true },
  ],
  win_back: [{ node: "Win-back email", sendsOfferCode: true }],
};

export function flowRefFor(template: FlowTemplate, segmentId: string): string {
  return `${template}:${segmentId}`;
}

export function webhookPath(clientSlug: string, template: FlowTemplate): string {
  return `${clientSlug}-${template.replaceAll("_", "-")}-${randomBytes(WEBHOOK_SECRET_BYTES).toString("hex")}`;
}

function credentialRole(value: string): CredentialRole | null {
  return CREDENTIAL_ROLES.find((role) => role === value) ?? null;
}

export type TemplateBinding = {
  readonly clientSlug: string;
  readonly template: FlowTemplate;
  readonly credentials: Readonly<Record<CredentialRole, string>>;
  readonly path: string;
};

function bindNode(node: N8nNode, binding: TemplateBinding): N8nNode {
  const credentials =
    node.credentials === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(node.credentials).map(([type, ref]) => {
            const role = ref.id === null ? null : credentialRole(ref.id);
            if (role === null) throw new Error(`template ${binding.template} node ${node.name} has no credential role`);
            return [type, { id: binding.credentials[role], name: `${role} (${binding.clientSlug})` }];
          }),
        );
  const bound = credentials === undefined ? node : { ...node, credentials };
  if (node.type !== WEBHOOK_NODE_TYPE) return bound;
  return {
    ...bound,
    parameters: { ...node.parameters, path: binding.path },
    webhookId: stableUuid(`${binding.clientSlug}/${binding.path}`),
  };
}

export type TemplateWorkflow = {
  readonly name: string;
  readonly nodes: readonly N8nNode[];
  readonly connections: Readonly<Record<string, unknown>>;
  readonly settings: Readonly<Record<string, unknown>>;
  readonly staticData: {
    readonly global: {
      readonly template: FlowTemplate;
      readonly client: string;
      readonly flow_ref: string;
      readonly params: FlowParams;
      readonly settings: FlowSettings;
    };
  };
};

export type Built =
  { readonly kind: "built"; readonly workflow: TemplateWorkflow } | { readonly kind: "invalid"; readonly note: string };

export function buildWorkflow(
  binding: TemplateBinding,
  input: {
    readonly name: string;
    readonly settings: FlowSettings;
    readonly params: Readonly<Record<string, FlowParamValue>>;
  },
): Built {
  const file = loadTemplate(binding.template);
  const params = parseParams(binding.template, { ...file.staticData.global.params, ...input.params });
  if (params.kind === "invalid") return params;
  const settings = flowSettingsSchema.safeParse(input.settings);
  if (!settings.success) return { kind: "invalid", note: issuesNote(settings.error.issues) };
  return {
    kind: "built",
    workflow: {
      name: input.name,
      nodes: file.nodes.map((node) => bindNode(node, binding)),
      connections: file.connections,
      settings: file.settings,
      staticData: {
        global: {
          template: binding.template,
          client: binding.clientSlug,
          flow_ref: input.name,
          params: params.params,
          settings: settings.data,
        },
      },
    },
  };
}
